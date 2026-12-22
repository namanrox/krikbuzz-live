import { pool, tx } from './db.js';
import { httpError } from './lib/errors.js';
import { matchFromRow } from './matchStore.js';
import { BUCKETS, bucketFor, checkPrediction, pointsFor } from './cricket/predictions.js';

/**
 * Lock-safe prediction insert. The match row is read FOR SHARE, and every ball insert
 * updates that row FOR UPDATE, so a prediction and the first ball of an over cannot
 * interleave: either the prediction commits first (accepted) or it sees the over started (423).
 */
export async function createPrediction({ matchId, userId, innings, over, bucket }) {
  if (!BUCKETS.includes(bucket)) throw httpError(400, 'invalid_bucket', `bucket must be one of ${BUCKETS.join(', ')}`);
  return tx(async (c) => {
    const { rows } = await c.query('SELECT * FROM matches WHERE id = $1 FOR SHARE', [matchId]);
    if (!rows[0]) throw httpError(404, 'match_not_found', 'Match not found');
    const m = matchFromRow(rows[0]);
    const check = checkPrediction(m, { innings, over });
    if (!check.ok) throw httpError(check.status, check.code, check.message);
    const inserted = await c.query(
      `INSERT INTO predictions (match_id, edition, user_id, innings, over_no, bucket) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (match_id, edition, user_id, innings, over_no) DO NOTHING
       RETURNING id, edition, innings, over_no, bucket, points, created_at`,
      [matchId, check.edition, userId, innings, over, bucket],
    );
    if (!inserted.rows[0]) throw httpError(409, 'already_predicted', 'You already predicted this over');
    return predictionDto(inserted.rows[0]);
  });
}

export function predictionDto(r) {
  return {
    id: r.id, edition: r.edition, innings: r.innings, over: r.over_no, bucket: r.bucket,
    points: r.points, createdAt: r.created_at,
    ...(r.runs !== undefined ? { actualRuns: r.runs, actualBucket: r.actual_bucket } : {}),
  };
}

export async function myPredictions(matchId, userId, edition) {
  const { rows } = await pool.query(
    `SELECT p.*, o.runs, o.bucket AS actual_bucket FROM predictions p
     LEFT JOIN over_results o ON o.match_id = p.match_id AND o.edition = p.edition AND o.innings = p.innings AND o.over_no = p.over_no
     WHERE p.match_id = $1 AND p.user_id = $2 AND p.edition >= $3
     ORDER BY p.edition DESC, p.innings DESC, p.over_no DESC LIMIT 30`,
    [matchId, userId, edition],
  );
  return rows.map(predictionDto);
}

/** Score every prediction for a finished over (idempotent: only unscored rows). */
export async function scoreOver({ matchId, edition, innings, over, runs }) {
  const bucket = bucketFor(runs);
  const [p0, p1, p2] = BUCKETS.map((b) => pointsFor(b, runs));
  await pool.query(
    `INSERT INTO over_results (match_id, edition, innings, over_no, runs, bucket) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING`,
    [matchId, edition, innings, over, runs, bucket],
  );
  const res = await pool.query(
    `UPDATE predictions SET scored_at = now(),
       points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
     WHERE match_id = $1 AND edition = $2 AND innings = $3 AND over_no = $4 AND points IS NULL`,
    [matchId, edition, innings, over, p0, p1, p2],
  );
  return { bucket, runs, scored: res.rowCount };
}

export async function leaderboard(matchId, limit = 20) {
  const { rows } = await pool.query(
    `SELECT u.id AS user_id, u.name,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*)::int AS predictions,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS exact
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, exact DESC, MIN(p.created_at) ASC
     LIMIT $2`,
    [matchId, limit],
  );
  return rows.map((r, i) => ({ rank: i + 1, userId: r.user_id, name: r.name, points: r.points, predictions: r.predictions, exact: r.exact }));
}
