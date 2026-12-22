// One line of commentary per ball. Generated AFTER the ball has been broadcast, on a small
// bounded queue, so the live feed never waits for the LLM. Falls back to a template line
// when the LLM is slow, down, backed up, or produces something the guard rejects.
import { llmAvailable, llmChat } from './llm.js';
import { ungroundedNumbers, unknownPlayers } from './guard.js';
import { matchChannel } from '../lib/bus.js';
import { dismissalText } from '../cricket/scorecard.js';

const MAX_CONCURRENT = 2;
const MAX_QUEUED = 4;

const pickLine = (seq, lines) => lines[seq % lines.length];

export function templateCommentary(ball) {
  const { batter, bowler, seq = 0 } = ball;
  if (ball.wicket) {
    const how = dismissalText(ball);
    return pickLine(seq, [
      `OUT! ${ball.wicket.playerOut} has to go, ${how}.`,
      `Gone! ${bowler} strikes and ${ball.wicket.playerOut} departs, ${how}.`,
      `Wicket! Big moment as ${ball.wicket.playerOut} walks back, ${how}.`,
    ]);
  }
  switch (ball.extraType) {
    case 'wd': return pickLine(seq, [`Wide from ${bowler}, straying down the leg side.`, `${bowler} loses his line, called wide.`]);
    case 'nb': return ball.runs
      ? `No ball from ${bowler}, and ${batter} cashes in off it.`
      : `No ball! ${bowler} oversteps.`;
    case 'b': return `Byes as the ball beats ${batter} and the keeper.`;
    case 'lb': return `Leg bye, off the pads of ${batter}.`;
    default: break;
  }
  switch (ball.runs) {
    case 0: return pickLine(seq, [`${bowler} to ${batter}, no run. Tight line.`, `Dot ball. ${batter} defends solidly.`, `${bowler} beats ${batter}! No run.`]);
    case 1: return pickLine(seq, [`${batter} works it away for a single.`, `Pushed into the gap, they take one.`]);
    case 2: return `${batter} places it well and they come back for two.`;
    case 3: return `Great running! ${batter} and partner hustle three.`;
    case 4: return pickLine(seq, [`FOUR! ${batter} finds the gap off ${bowler}.`, `Cracking shot! ${batter} races it to the fence.`]);
    case 6: return pickLine(seq, [`SIX! ${batter} launches ${bowler} into the stands!`, `That's huge! ${batter} clears the rope.`]);
    default: return `${batter} adds runs.`;
  }
}

/** Only these fields reach the model: the ball itself and the score after it. */
export function commentaryFacts(ball) {
  const s = ball.score || {};
  return {
    overNumber: ball.over + 1,
    delivery: `${ball.over}.${ball.ballInOver}`,
    bowler: ball.bowler,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    battingTeam: ball.battingTeam,
    runsOffBat: ball.runs,
    extras: ball.extras,
    extraType: { wd: 'wide', nb: 'no ball', b: 'byes', lb: 'leg byes' }[ball.extraType] || null,
    wicket: ball.wicket ? { ...ball.wicket, howOut: dismissalText(ball) } : null,
    scoreAfter: `${s.runs}/${s.wickets}`,
    oversAfter: s.overs,
    target: s.target,
  };
}

export function validateCommentary(text, ball, allPlayers = []) {
  if (!text || text.length > 220 || text.includes('\n')) return false;
  const facts = commentaryFacts(ball);
  if (ungroundedNumbers(text, facts).length) return false;
  const named = [ball.batter, ball.nonStriker, ball.bowler, ball.wicket?.fielder].filter(Boolean);
  if (unknownPlayers(text, allPlayers, named).length) return false;
  const lower = text.toLowerCase();
  if (!ball.wicket && /\b(wicket|dismissed|caught|lbw|stumped|run out|bowled him|walks back|departs)\b/.test(lower)) return false;
  if (ball.runs !== 6 && /\bsix\b|maximum/.test(lower)) return false;
  if (ball.runs !== 4 && /\bfour\b/.test(lower)) return false;
  if (ball.runs < 4 && /boundary|rope|fence|stands/.test(lower)) return false;
  return true;
}

const SYSTEM = `You are an energetic Indian TV cricket commentator.
Write exactly ONE line (max 22 words) about the single delivery described in the JSON.
Rules: use ONLY facts in the JSON. Do not invent statistics, records, shot directions, fielding positions,
player history or any number that is not in the JSON. No hashtags, no emojis, no quotes. Output only the line.`;

export function createCommentator({ pool, bus, allPlayers = [], hasViewers = () => true }) {
  const queue = [];
  let active = 0;

  async function generate(ball) {
    // Nobody watching -> don't spend LLM quota; the line is still stored for replays.
    if (!hasViewers() || !llmAvailable('background')) return { text: templateCommentary(ball), source: 'template' };
    try {
      const raw = await llmChat(
        [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: JSON.stringify(commentaryFacts(ball)) },
        ],
        { maxTokens: 60, temperature: 0.7, timeoutMs: 3500, priority: 'background' },
      );
      const text = raw.replace(/^["'\s]+|["'\s]+$/g, '').split('\n')[0];
      if (validateCommentary(text, ball, allPlayers)) return { text, source: 'ai' };
    } catch {
      /* fall through to template */
    }
    return { text: templateCommentary(ball), source: 'template' };
  }

  async function finish(ball, { text, source }) {
    try {
      await pool.query('UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4', [
        text, source, ball.matchId, ball.seq,
      ]);
      bus.publish(matchChannel(ball.matchId), { type: 'commentary', matchId: ball.matchId, seq: ball.seq, text, source });
    } catch (err) {
      console.error('[commentary] store failed', err.message);
    }
  }

  function pump() {
    while (active < MAX_CONCURRENT && queue.length) {
      const ball = queue.shift();
      active += 1;
      generate(ball)
        .then((c) => finish(ball, c))
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  }

  return {
    enqueue(ball) {
      queue.push(ball);
      // Backpressure: if the LLM can't keep up, the oldest waiting balls get template lines now.
      while (queue.length > MAX_QUEUED) {
        const stale = queue.shift();
        finish(stale, { text: templateCommentary(stale), source: 'template' });
      }
      pump();
    },
  };
}
