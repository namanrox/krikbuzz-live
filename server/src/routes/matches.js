import { Router } from 'express';
import { pool } from '../db.js';
import { config } from '../config.js';
import { httpError } from '../lib/errors.js';
import { authenticate, requireRole } from '../lib/auth.js';
import { CONTROL_CHANNEL, matchChannel } from '../lib/bus.js';
import { ballFromRow, getLiveState, loadMatch, matchFromRow } from '../matchStore.js';
import { createPrediction, leaderboard, myPredictions } from '../predictionStore.js';
import { fullScorecard, snapshot } from '../cricket/scorecard.js';
import { nextOpenOver, BUCKETS } from '../cricket/predictions.js';
import { buildFacts, knownPlayers } from '../cricket/facts.js';
import { answerQuestion } from '../ai/ask.js';
import { moderate } from '../ai/moderation.js';

const MAX_BALLS_PER_REQUEST = 20_000;

export function matchesRouter({ bus, chatLimiter, askLimiter }) {
  const r = Router();

  async function requireMatch(req) {
    const match = await loadMatch(req.params.id);
    if (!match) throw httpError(404, 'match_not_found', 'Match not found');
    return match;
  }

  const matchSummary = (m, lastBall) => ({
    id: m.id,
    title: m.title,
    teams: [m.teamA, m.teamB],
    status: m.status,
    edition: m.edition,
    oversPerInnings: m.oversPerInnings,
    lastSeq: m.lastSeq,
    score: lastBall?.score ?? null,
  });

  r.get('/', async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT m.*, b.data AS last_ball FROM matches m
       LEFT JOIN balls b ON b.match_id = m.id AND b.seq = m.last_seq
       ORDER BY (m.id = 'demo') DESC, m.created_at DESC`,
    );
    res.json({ matches: rows.map((row) => matchSummary(matchFromRow(row), row.last_ball)) });
  });

  r.get('/:id', async (req, res) => {
    const live = await getLiveState(req.params.id);
    if (!live) throw httpError(404, 'match_not_found', 'Match not found');
    const { match, state } = live;
    const summaries = await pool.query(
      'SELECT data FROM innings_summaries WHERE match_id = $1 AND edition = $2 ORDER BY innings',
      [match.id, match.edition],
    );
    res.json({
      match: {
        ...matchSummary(match, null),
        editionStartSeq: match.editionStartSeq,
        squads: match.squads,
        result: match.result,
      },
      live: snapshot(state),
      scorecard: fullScorecard(state),
      nextOver: nextOpenOver(match),
      buckets: BUCKETS,
      summaries: summaries.rows.map((s) => s.data),
    });
  });

  r.get('/:id/scorecard', async (req, res) => {
    const live = await getLiveState(req.params.id);
    if (!live) throw httpError(404, 'match_not_found', 'Match not found');
    res.json({ lastSeq: live.match.lastSeq, live: snapshot(live.state), scorecard: fullScorecard(live.state) });
  });

  // Contract: every ball after `since`, in seq order.
  r.get('/:id/balls', async (req, res) => {
    const match = await requireMatch(req);
    const sinceRaw = req.query.since ?? '0';
    if (!/^\d+$/.test(String(sinceRaw))) throw httpError(400, 'invalid_since', 'since must be a non-negative integer');
    const since = Number(sinceRaw);
    const limit = req.query.limit ? Math.min(Number(req.query.limit) || 0, MAX_BALLS_PER_REQUEST) : MAX_BALLS_PER_REQUEST;
    const { rows } = await pool.query(
      'SELECT seq, data, commentary, commentary_source FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3',
      [match.id, since, limit],
    );
    const balls = rows.map(ballFromRow);
    res.json({ balls, lastSeq: match.lastSeq, hasMore: balls.length > 0 && balls.at(-1).seq < match.lastSeq });
  });

  // ---- Predictions -------------------------------------------------------
  r.post('/:id/predictions', authenticate(), async (req, res) => {
    const { innings, over, bucket } = req.body ?? {};
    const prediction = await createPrediction({
      matchId: req.params.id,
      userId: req.user.id,
      innings: Number.isInteger(innings) ? innings : Number(innings),
      over: Number.isInteger(over) ? over : Number(over),
      bucket: String(bucket ?? ''),
    });
    res.status(201).json({ prediction });
  });

  r.get('/:id/predictions/me', authenticate(), async (req, res) => {
    const match = await requireMatch(req);
    res.json({
      nextOver: nextOpenOver(match),
      predictions: await myPredictions(match.id, req.user.id, match.edition),
    });
  });

  r.get('/:id/leaderboard', async (req, res) => {
    const match = await requireMatch(req);
    res.json({ leaderboard: await leaderboard(match.id, 50) });
  });

  // ---- Chat --------------------------------------------------------------
  r.get('/:id/chat', async (req, res) => {
    const match = await requireMatch(req);
    const { rows } = await pool.query(
      `SELECT c.id, c.user_id, u.name, c.text, c.created_at FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`,
      [match.id],
    );
    res.json({ messages: rows.reverse().map(chatDto) });
  });

  r.post('/:id/chat', authenticate(), async (req, res) => {
    const match = await requireMatch(req);
    const text = String(req.body?.text ?? '').trim();
    if (!text) throw httpError(400, 'empty_message', 'Message text is required');
    if (text.length > 280) throw httpError(400, 'message_too_long', 'Messages are limited to 280 characters');

    const rate = await chatLimiter.hit(`${req.user.id}`);
    if (!rate.allowed) {
      res.set('Retry-After', String(Math.ceil(rate.retryAfterMs / 1000)));
      throw httpError(429, 'rate_limited', `Slow down: max ${config.chatLimit} messages per ${config.chatWindowMs / 1000} seconds`, {
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const verdict = await moderate(text);
    if (!verdict.allowed) {
      throw httpError(422, 'message_blocked', 'Message blocked by moderation: keep it about the cricket, no abuse', {
        category: verdict.category,
      });
    }

    const { rows } = await pool.query(
      'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, user_id, text, created_at',
      [match.id, req.user.id, text],
    );
    const message = chatDto({ ...rows[0], name: req.user.name });
    bus.publish(matchChannel(match.id), { type: 'chat', matchId: match.id, message });
    res.status(201).json({ message });
  });

  // ---- Ask the match -----------------------------------------------------
  r.post('/:id/ask', askLimiter, async (req, res) => {
    const question = String(req.body?.question ?? '').trim();
    if (!question) throw httpError(400, 'empty_question', 'question is required');
    if (question.length > 300) throw httpError(400, 'question_too_long', 'Questions are limited to 300 characters');
    const live = await getLiveState(req.params.id);
    if (!live) throw httpError(404, 'match_not_found', 'Match not found');
    const facts = buildFacts(live.match, live.state);
    const result = await answerQuestion(question, facts, knownPlayers(live.match));
    res.json({ ...result, asOfSeq: live.match.lastSeq });
  });

  // ---- Admin -------------------------------------------------------------
  r.post('/:id/simulate', authenticate(), requireRole('admin'), async (req, res) => {
    const match = await requireMatch(req);
    const action = String(req.body?.action ?? 'step');
    const allowed = ['step', 'pause', 'resume', 'start', 'reset', 'speed'];
    if (!allowed.includes(action)) throw httpError(400, 'invalid_action', `action must be one of ${allowed.join(', ')}`);
    // Routed through the bus so it reaches whichever instance currently runs the simulator.
    bus.publish(CONTROL_CHANNEL, { type: 'simulate', matchId: match.id, action, intervalMs: req.body?.intervalMs });
    res.status(202).json({ ok: true, matchId: match.id, action });
  });

  return r;
}

function chatDto(r) {
  return { id: r.id, userId: r.user_id, name: r.name, text: r.text, createdAt: r.created_at };
}
