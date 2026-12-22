// Leader election with a Postgres session advisory lock: exactly one API instance runs the
// simulator (single writer => a clean, gap-free seq). If the leader dies its DB session ends,
// the lock is released and another instance takes over within RETRY_MS.
import pg from 'pg';
import { pgOptions } from '../db.js';

const LOCK_ID = 4_242_002;
const RETRY_MS = 2000; // failover well inside the 3 s ball budget
const HEARTBEAT_MS = 10_000;

export function runAsLeader({ onElected, onDemoted }) {
  let client = null;
  let leader = false;
  let stopped = false;
  let heartbeat = null;
  let retryTimer = null;

  // De-duplicated retry so a connection error and a failed heartbeat can't start two attempts.
  function retryLater() {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      attempt();
    }, RETRY_MS);
  }

  async function release() {
    clearInterval(heartbeat);
    const c = client;
    client = null;
    if (c) await c.end().catch(() => {});
    if (leader) {
      leader = false;
      console.warn('[leader] lost leadership');
      onDemoted?.();
    }
  }

  async function attempt() {
    if (stopped) return;
    try {
      client = new pg.Client(pgOptions());
      client.on('error', (err) => {
        console.error('[leader] connection error:', err.message);
        release().then(retryLater);
      });
      await client.connect();
      const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_ID]);
      if (rows[0].ok) {
        leader = true;
        console.log('[leader] this instance is the simulator leader');
        heartbeat = setInterval(() => {
          client?.query('SELECT 1').catch(() => release().then(retryLater));
        }, HEARTBEAT_MS);
        await onElected();
        return;
      }
      await client.end();
      client = null;
    } catch (err) {
      console.error('[leader] election attempt failed:', err.message);
      await release();
    }
    retryLater();
  }

  attempt();
  return {
    isLeader: () => leader,
    async stop() {
      stopped = true;
      clearTimeout(retryTimer);
      await release();
    },
  };
}
