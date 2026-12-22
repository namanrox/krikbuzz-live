// Loading matches and rebuilding live state from stored balls (shared by API + simulator).
import { pool } from './db.js';
import { config } from './config.js';
import { DEMO_TEAMS } from './cricket/teams.js';
import { stateFromBalls } from './cricket/scorecard.js';

export function matchFromRow(r) {
  return {
    id: r.id,
    title: r.title,
    teamA: r.team_a,
    teamB: r.team_b,
    squads: r.squads,
    oversPerInnings: r.overs_per_innings,
    status: r.status,
    edition: r.edition,
    editionStartSeq: r.edition_start_seq,
    lastSeq: r.last_seq,
    curInnings: r.cur_innings,
    curOver: r.cur_over,
    overDone: r.over_done,
    inningsDone: r.innings_done,
    result: r.result,
  };
}

export async function loadMatch(matchId, db = pool) {
  const { rows } = await db.query('SELECT * FROM matches WHERE id = $1', [matchId]);
  return rows[0] ? matchFromRow(rows[0]) : null;
}

export async function ensureDemoMatch() {
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, squads, overs_per_innings, status)
     VALUES ('demo', $1, $2, $3, $4, $5, 'live') ON CONFLICT (id) DO NOTHING`,
    [`${DEMO_TEAMS.teamA} vs ${DEMO_TEAMS.teamB}`, DEMO_TEAMS.teamA, DEMO_TEAMS.teamB, DEMO_TEAMS.squads, config.oversPerInnings],
  );
}

/** Row -> public ball object (identical to the WebSocket "ball" message). */
export function ballFromRow(row) {
  return { ...row.data, commentary: row.commentary ?? null, commentarySource: row.commentary_source ?? null };
}

export async function editionBalls(matchId, edition) {
  const { rows } = await pool.query('SELECT data FROM balls WHERE match_id = $1 AND edition = $2 ORDER BY seq', [matchId, edition]);
  return rows.map((r) => r.data);
}

// Memoised by last_seq: N requests for the same ball share one rebuild.
const cache = new Map();

export async function getLiveState(matchId) {
  const match = await loadMatch(matchId);
  if (!match) return null;
  const hit = cache.get(matchId);
  if (hit && hit.lastSeq === match.lastSeq) return { match, state: await hit.promise };
  const promise = editionBalls(matchId, match.edition).then((balls) => stateFromBalls(match, match.edition, balls));
  cache.set(matchId, { lastSeq: match.lastSeq, promise });
  try {
    return { match, state: await promise };
  } catch (err) {
    cache.delete(matchId);
    throw err;
  }
}
