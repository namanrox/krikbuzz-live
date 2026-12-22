import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ungroundedNumbers, numbersIn } from '../../src/ai/guard.js';
import { localModeration, moderate } from '../../src/ai/moderation.js';
import { answerQuestion, answerByRules, REFUSAL } from '../../src/ai/ask.js';
import { templateCommentary, validateCommentary } from '../../src/ai/commentary.js';
import { fallbackSummary, inningsFacts } from '../../src/ai/summary.js';
import { buildFacts, knownPlayers } from '../../src/cricket/facts.js';
import { applyBall, newMatchState, snapshot } from '../../src/cricket/scorecard.js';
import { nextDelivery, mulberry32 } from '../../src/cricket/engine.js';
import { DEMO_TEAMS } from '../../src/cricket/teams.js';

// No LLM in unit tests: everything must work on the deterministic paths.
delete process.env.LLM_API_KEY;

const match = { id: 'demo', title: 'Mumbai Monsoons vs Chennai Cyclones', ...DEMO_TEAMS, oversPerInnings: 6 };
function playedState(balls = 50, seed = 7) {
  const s = newMatchState(match, 1);
  const rng = mulberry32(seed);
  for (let i = 0; i < balls && s.status !== 'complete'; i++) applyBall(s, nextDelivery(s, rng));
  return s;
}

test('guard: numbers must exist in the facts', () => {
  const facts = { runs: 45, wickets: 2, runRate: 8.18, overs: '5.3' };
  assert.deepEqual(ungroundedNumbers('They are 45/2 after 5.3 overs', facts), []);
  assert.deepEqual(ungroundedNumbers('Run rate 8.2', facts), []); // rounding of 8.18
  assert.deepEqual(ungroundedNumbers('They scored 47 runs', facts), ['47']);
  assert.deepEqual(ungroundedNumbers('three sixes', facts), ['3']); // 'sixes' is a term, not a number
  assert.deepEqual(numbersIn('a fifty!'), ['50']);
});

test('moderation: blocks abuse, allows banter', () => {
  for (const bad of ['you are an idiot', 'f*** you', 'what a b*tch', 'f u c k this', 'chutiya umpire', 'I will kill you', 'ur so stupid', 'sh1t team']) {
    assert.equal(localModeration(bad).allowed, false, bad);
  }
  for (const ok of ['What a shot!', 'stupid shot to get out there', 'Kohli-style cover drive 🔥', 'bc of the rain delay', 'chod do yaar, next over']) {
    assert.equal(localModeration(ok).allowed, true, ok);
  }
});

test('moderate() without an LLM uses the local filter', async () => {
  assert.equal((await moderate('you idiot')).allowed, false);
  assert.equal((await moderate('Come on Mumbai!')).allowed, true);
});

test('ask: top scorer is computed from data', async () => {
  const s = playedState(60);
  const facts = buildFacts(match, s);
  const res = await answerQuestion('Who is the top scorer?', facts, knownPlayers(match));
  assert.equal(res.source, 'rules');
  const batters = facts.innings.flatMap((i) => i.batters);
  const top = Math.max(...batters.map((b) => b.runs));
  assert.ok(res.answer.includes(String(top)), res.answer);
  assert.deepEqual(ungroundedNumbers(res.answer, facts).filter((n) => !['0', '1'].includes(n)), []);
});

test('ask: many question types answer with grounded numbers only', async () => {
  const s = playedState(70);
  const facts = buildFacts(match, s);
  const qs = ['what is the score?', 'best bowler?', 'how many sixes?', 'run rate?', 'who is batting?', 'who is bowling', 'extras?', 'last wicket?', 'who won?', 'how many runs does Mumbai need'];
  for (const q of qs) {
    const r = await answerQuestion(q, facts, knownPlayers(match));
    assert.notEqual(r.source, 'refusal', q);
    assert.deepEqual(ungroundedNumbers(r.answer, facts), [], `${q} -> ${r.answer}`);
  }
});

test('ask: bowling questions are not mistaken for batting ones', async () => {
  const facts = buildFacts(match, playedState(60));
  const r = answerByRules('Which bowler has conceded the most runs?', facts, knownPlayers(match));
  assert.equal(r.rule, 'most-expensive');
  const bowlers = facts.innings.flatMap((i) => i.bowlers);
  const worst = Math.max(...bowlers.map((b) => b.runs));
  assert.match(r.answer, new RegExp(`conceded the most runs: \\d+/${worst} `));
});

test('ask: strike rate, economy and dot balls are answered from data', async () => {
  const facts = buildFacts(match, playedState(60));
  for (const [q, rule] of [['Which over was the most expensive and who bowled it?', 'expensive-over'], ['Who has the highest strike rate?', 'strike-rate'], ['best economy?', 'economy'], ['How many dot balls in the last over?', 'dots'], ['dot balls so far?', 'dots']]) {
    const r = answerByRules(q, facts, knownPlayers(match));
    assert.equal(r.rule, rule, q);
    assert.deepEqual(ungroundedNumbers(r.answer, facts), [], `${q} -> ${r.answer}`);
  }
});

test('ask: player-specific question', async () => {
  const s = playedState(20);
  const facts = buildFacts(match, s);
  const r = answerByRules('how many runs has Aarav Mehta scored?', facts, knownPlayers(match));
  assert.match(r.answer, /Aarav Mehta/);
});

test('ask: refuses what the data cannot answer', async () => {
  const facts = buildFacts(match, playedState(30));
  for (const q of ["What is Aarav Mehta's career average?", 'Who will win the match?', "What's the weather in Mumbai?", 'Write me a poem about pizza']) {
    const r = await answerQuestion(q, facts, knownPlayers(match));
    assert.equal(r.answer, REFUSAL, q);
  }
});

test('ask: before the first ball there are no stats', async () => {
  const facts = buildFacts(match, newMatchState(match, 1));
  const r = await answerQuestion('who is the top scorer?', facts, knownPlayers(match));
  assert.match(r.answer, /not started/);
});

test('commentary: template lines exist for every outcome and validation catches lies', () => {
  const s = newMatchState(match, 1);
  const rng = mulberry32(3);
  for (let i = 0; i < 120 && s.status !== 'complete'; i++) {
    const d = nextDelivery(s, rng);
    applyBall(s, d);
    const b = { ...d, seq: i + 1, score: snapshot(s) };
    const line = templateCommentary(b);
    assert.ok(line.length > 5);
    if (!b.wicket) assert.equal(validateCommentary(`WICKET! ${b.batter} is caught!`, b), false);
    assert.equal(validateCommentary(`${b.batter} smashes it for 99 runs`, b), false);
  }
});

test('innings summary fallback has 3 grounded highlights', () => {
  const s = playedState(400);
  const facts = buildFacts(match, s);
  const f = inningsFacts(facts, 1);
  const out = fallbackSummary(f);
  assert.equal(out.highlights.length, 3);
  for (const t of [out.summary, ...out.highlights]) assert.deepEqual(ungroundedNumbers(t, f), [], t);
});
