// WebSocket hub at /ws?matchId=<id>&since=<seq>
//
// Reconnect replay without gaps or duplicates:
//   1. the socket joins the match room FIRST, with live events buffered (not sent)
//   2. every stored ball with seq > since is streamed from Postgres in order (pages of 500)
//   3. the buffer is flushed, skipping balls already sent (seq <= lastSent)
//   4. from then on live events go straight through; ball seq is checked so nothing is sent twice
// Because the client joins the room before reading the DB, a ball committed during the replay
// is in the DB read, in the buffer, or in both, and is never missed.
import { WebSocketServer, WebSocket } from 'ws';
import { pool } from './db.js';
import { ballFromRow } from './matchStore.js';

const PAGE = 500;
const HEARTBEAT_MS = 30_000;
const MAX_BUFFERED_BYTES = 1_000_000; // slow consumer protection

export function attachWsHub(server, { bus }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4096 });
  const rooms = new Map(); // matchId -> Set<client>
  const knownMatches = new Map(); // matchId -> exists (cache)

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws' && url.pathname !== '/ws/') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, url).catch((err) => {
      console.error('[ws] connection setup failed', err.message);
      ws.close(1011, 'server error');
    }));
  });

  function send(client, raw) {
    const { ws } = client;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      ws.terminate(); // it will reconnect with its last seq and catch up from the DB
      return;
    }
    ws.send(raw);
  }

  function deliver(client, raw, seq) {
    if (client.pending) {
      client.pending.push([raw, seq]);
      return;
    }
    if (seq != null) {
      if (seq <= client.lastSeq) return;
      client.lastSeq = seq;
    }
    send(client, raw);
  }

  bus.subscribe((channel, raw) => {
    if (!channel.startsWith('match:')) return;
    const room = rooms.get(channel.slice(6));
    if (!room || room.size === 0) return;
    // Only ball events carry a seq that must be de-duplicated; parse cheaply once per event.
    let seq = null;
    if (raw.startsWith('{"type":"ball"')) seq = JSON.parse(raw).seq;
    for (const client of room) deliver(client, raw, seq);
  });

  async function matchExists(matchId) {
    if (knownMatches.get(matchId)) return true;
    const { rows } = await pool.query('SELECT last_seq FROM matches WHERE id = $1', [matchId]);
    if (rows[0]) knownMatches.set(matchId, true);
    return Boolean(rows[0]);
  }

  async function onConnection(ws, url) {
    const matchId = url.searchParams.get('matchId');
    const sinceRaw = url.searchParams.get('since');
    if (!matchId) return ws.close(1008, 'matchId is required');
    if (!(await matchExists(matchId))) return ws.close(4404, 'match not found');

    const since = sinceRaw != null && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : null;
    const client = { ws, matchId, lastSeq: since ?? -1, pending: since != null ? [] : null, alive: true };

    let room = rooms.get(matchId);
    if (!room) rooms.set(matchId, (room = new Set()));
    room.add(client);
    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
    });
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (data) => {
      // Optional app-level ping for clients that can't see protocol pings.
      if (data.toString() === 'ping') ws.send('{"type":"pong"}');
    });
    ws.on('error', () => {});

    if (since == null) return; // live only

    try {
      let cursor = since;
      for (;;) {
        const { rows } = await pool.query(
          'SELECT seq, data, commentary, commentary_source FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3',
          [matchId, cursor, PAGE],
        );
        for (const row of rows) {
          if (ws.readyState !== WebSocket.OPEN) return;
          ws.send(JSON.stringify(ballFromRow(row)));
          client.lastSeq = row.seq;
        }
        if (rows.length < PAGE) break;
        cursor = rows[rows.length - 1].seq;
      }
    } catch (err) {
      console.error('[ws] replay failed', err.message);
      ws.close(1011, 'replay failed');
      return;
    }

    const buffered = client.pending;
    client.pending = null;
    for (const [raw, seq] of buffered) deliver(client, raw, seq);
  }

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.alive) {
          client.ws.terminate();
          continue;
        }
        client.alive = false;
        client.ws.ping();
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    stats() {
      let connections = 0;
      const perMatch = {};
      for (const [id, room] of rooms) {
        perMatch[id] = room.size;
        connections += room.size;
      }
      return { connections, perMatch };
    },
    close() {
      clearInterval(heartbeat);
      for (const room of rooms.values()) for (const c of room) c.ws.close(1001, 'server shutting down');
      wss.close();
    },
  };
}
