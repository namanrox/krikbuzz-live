import http from 'node:http';
import { config } from './config.js';
import { migrate, pool } from './db.js';
import { createBus, CONTROL_CHANNEL, matchChannel } from './lib/bus.js';
import { seedAdmin, seedDemoFan } from './lib/auth.js';
import { initPush } from './lib/push.js';
import { createApp } from './app.js';
import { attachWsHub } from './ws.js';
import { ensureDemoMatch } from './matchStore.js';
import { SimulatorManager } from './sim/simulator.js';
import { runAsLeader } from './sim/leader.js';
import { createCommentator } from './ai/commentary.js';
import { generateInningsSummary } from './ai/summary.js';
import { buildFacts, knownPlayers } from './cricket/facts.js';
import { leaderboard, scoreOver } from './predictionStore.js';
import { DEMO_TEAMS } from './cricket/teams.js';
import { llmEnabled } from './ai/llm.js';

// Leader-only chores for small free-tier deployments (both are off unless configured).
const HOUSEKEEPING_MS = 10 * 60_000;
let housekeepingTimer = null;

async function pruneOldEditions() {
  if (config.keepEditions <= 0) return;
  const { rowCount } = await pool.query(
    `DELETE FROM balls b USING matches m
      WHERE b.match_id = m.id AND b.edition <= m.edition - $1`,
    [config.keepEditions],
  );
  if (rowCount) console.log(`[housekeeping] pruned ${rowCount} balls from old editions`);
}

async function keepAlive() {
  if (!config.keepAliveUrl) return;
  const res = await fetch(new URL('/api/health', config.keepAliveUrl), { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) console.warn(`[housekeeping] keep-alive ping returned ${res.status}`);
}

function startHousekeeping() {
  if (housekeepingTimer || (config.keepEditions <= 0 && !config.keepAliveUrl)) return;
  const run = () => {
    pruneOldEditions().catch((err) => console.warn('[housekeeping] prune failed:', err.message));
    keepAlive().catch((err) => console.warn('[housekeeping] keep-alive failed:', err.message));
  };
  run();
  housekeepingTimer = setInterval(run, HOUSEKEEPING_MS);
  housekeepingTimer.unref();
}

function stopHousekeeping() {
  clearInterval(housekeepingTimer);
  housekeepingTimer = null;
}

async function main() {
  await migrate();
  await seedAdmin();
  await seedDemoFan();
  await ensureDemoMatch();

  const bus = await createBus(config.redisUrl);
  const push = await initPush().catch((err) => {
    console.warn('[push] disabled:', err.message);
    return null;
  });

  let manager = null;
  const allPlayers = Object.values(DEMO_TEAMS.squads).flat();
  // Viewer presence: per-ball AI commentary only spends LLM quota while someone is watching.
  // Each instance reports its socket count to Redis; locally we just ask our own hub.
  const hubRef = {};
  let clusterViewers = 0;
  const localViewers = () => hubRef.hub?.stats().connections ?? 0;
  async function refreshViewers() {
    if (!bus.redis) return;
    await bus.redis.set(`kb:viewers:${config.instanceId}`, localViewers(), 'EX', 30);
    const keys = await bus.redis.keys('kb:viewers:*');
    const values = keys.length ? await bus.redis.mget(keys) : [];
    clusterViewers = values.reduce((sum, v) => sum + Number(v || 0), 0);
  }
  setInterval(() => refreshViewers().catch(() => {}), 5000).unref();
  const hasViewers = () => (bus.redis ? Math.max(clusterViewers, localViewers()) : localViewers()) > 0;

  const commentator = createCommentator({ pool, bus, allPlayers, hasViewers });

  // Side effects of a ball. All asynchronous: the ball has already been broadcast.
  function onBall(ball, outcome, state) {
    commentator.enqueue(ball);

    if (outcome.overDone) {
      scoreOver({ matchId: ball.matchId, edition: ball.edition, innings: ball.innings, over: ball.over, runs: outcome.overRuns })
        .then(async (res) => {
          bus.publish(matchChannel(ball.matchId), {
            type: 'over_complete', matchId: ball.matchId, edition: ball.edition, innings: ball.innings,
            over: ball.over, runs: res.runs, bucket: res.bucket, scored: res.scored,
          });
          bus.publish(matchChannel(ball.matchId), {
            type: 'leaderboard', matchId: ball.matchId, leaderboard: await leaderboard(ball.matchId, 20),
          });
        })
        .catch((err) => console.error('[predictions] scoring failed', err.message));
    }

    if (outcome.inningsDone) {
      const match = { id: ball.matchId, title: '', teamA: '', teamB: '', squads: state.squads };
      const facts = buildFacts(match, structuredClone(state));
      generateInningsSummary(facts, outcome.innings)
        .then(async (summary) => {
          if (!summary) return;
          await pool.query(
            `INSERT INTO innings_summaries (match_id, edition, innings, data) VALUES ($1, $2, $3, $4)
             ON CONFLICT (match_id, edition, innings) DO UPDATE SET data = EXCLUDED.data`,
            [ball.matchId, ball.edition, outcome.innings, summary],
          );
          bus.publish(matchChannel(ball.matchId), { type: 'innings_summary', matchId: ball.matchId, edition: ball.edition, summary });
        })
        .catch((err) => console.error('[summary] failed', err.message));
    }

    if (ball.wicket && push) push.notifyWicket(ball).catch((err) => console.warn('[push] send failed', err.message));
  }

  bus.subscribe((channel, raw) => {
    if (channel !== CONTROL_CHANNEL || !manager) return;
    const msg = JSON.parse(raw);
    if (msg.type === 'simulate') manager.control(msg).catch((err) => console.error('[sim] control failed', err.message));
  });

  let leader = null;
  const app = createApp({ bus, push, hub: { stats: () => hubRef.hub?.stats() }, leader: { isLeader: () => leader?.isLeader() ?? false } });
  const server = http.createServer(app);
  hubRef.hub = attachWsHub(server, { bus });
  server.keepAliveTimeout = 65_000;

  await new Promise((resolve) => server.listen(config.port, resolve));
  console.log(
    `[krikbuzz] ${config.instanceId} listening on :${config.port} | bus=${bus.kind} | llm=${llmEnabled() ? config.llm.provider : 'none (template fallbacks)'}`,
  );

  if (config.runSimulator) {
    leader = runAsLeader({
      onElected: async () => {
        manager = new SimulatorManager({ bus, intervalMs: config.ballIntervalMs, onBall });
        await manager.startAll();
        startHousekeeping();
      },
      onDemoted: () => {
        manager?.stopAll();
        manager = null;
        stopHousekeeping();
      },
    });
  }

  const shutdown = async (signal) => {
    console.log(`[krikbuzz] ${signal}: shutting down`);
    stopHousekeeping();
    manager?.stopAll();
    await leader?.stop();
    hubRef.hub.close();
    server.close();
    await bus.close();
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[krikbuzz] fatal startup error', err);
  process.exit(1);
});
