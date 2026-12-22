import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBall, newMatchState, snapshot, fullScorecard, oversString, runRate, stateFromBalls } from '../../src/cricket/scorecard.js';
import { nextDelivery, mulberry32 } from '../../src/cricket/engine.js';
import { DEMO_TEAMS } from '../../src/cricket/teams.js';

const match = { id: 'm1', ...DEMO_TEAMS, oversPerInnings: 2 };
const [A1, A2, A3] = DEMO_TEAMS.squads['Mumbai Monsoons'];
const BOWLER = DEMO_TEAMS.squads['Chennai Cyclones'][6];

function ball(over, extra = {}) {
  return { innings: 1, over, legal: true, batter: A1, nonStriker: A2, bowler: BOWLER, runs: 0, extras: 0, extraType: null, wicket: null, ...extra };
}

test('oversString and runRate count legal balls only', () => {
  assert.equal(oversString(0), '0.0');
  assert.equal(oversString(9), '1.3');
  assert.equal(runRate(15, 9), 10);
  assert.equal(runRate(0, 0), 0);
});

test('wides and no-balls add runs but not legal balls', () => {
  const s = newMatchState(match);
  applyBall(s, ball(0, { legal: false, extraType: 'wd', extras: 1 }));
  applyBall(s, ball(0, { legal: false, extraType: 'nb', extras: 1, runs: 4 }));
  applyBall(s, ball(0, { runs: 1 }));
  const snap = snapshot(s);
  assert.equal(snap.runs, 7);
  assert.equal(snap.legalBalls, 1);
  assert.equal(snap.overs, '0.1');
  const card = fullScorecard(s).innings[0];
  const batter = card.batters.find((b) => b.name === A1);
  assert.equal(batter.runs, 5); // 4 off the no-ball + 1
  assert.equal(batter.balls, 2); // the wide is not a ball faced, the no-ball is
  assert.equal(batter.fours, 1);
  assert.deepEqual(card.extras, { wd: 1, nb: 1, b: 0, lb: 0, total: 2 });
  assert.equal(card.bowlers[0].runs, 7); // wides + no-balls are charged to the bowler
});

test('byes count to the team, not to batter or bowler', () => {
  const s = newMatchState(match);
  applyBall(s, ball(0, { extraType: 'lb', extras: 1 }));
  const card = fullScorecard(s).innings[0];
  assert.equal(card.runs, 1);
  assert.equal(card.batters[0].runs, 0);
  assert.equal(card.bowlers[0].runs, 0);
});

test('strike rotates on odd runs and at the end of the over', () => {
  const s = newMatchState(match);
  applyBall(s, ball(0, { runs: 1 }));
  assert.equal(snapshot(s).striker.name, A2);
  for (let i = 0; i < 5; i++) applyBall(s, ball(0, { batter: s.innings[0].striker, nonStriker: s.innings[0].nonStriker }));
  // 6 legal balls: over complete -> swap back
  assert.equal(snapshot(s).overs, '1.0');
  assert.equal(snapshot(s).striker.name, A1);
});

test('a wicket brings in the next batter and records fall of wicket', () => {
  const s = newMatchState(match);
  applyBall(s, ball(0, { runs: 4 }));
  const out = applyBall(s, ball(0, { wicket: { kind: 'bowled', playerOut: A1, fielder: null } }));
  assert.equal(out.overDone, false);
  const snap = snapshot(s);
  assert.equal(snap.wickets, 1);
  assert.equal(snap.striker.name, A3);
  const card = fullScorecard(s).innings[0];
  assert.equal(card.batters.find((b) => b.name === A1).dismissal, `b ${BOWLER}`);
  assert.deepEqual(card.fallOfWickets[0], { wicket: 1, runs: 4, overs: '0.2', player: A1 });
});

test('innings ends after the allotted overs and the chase can end early', () => {
  const s = newMatchState(match);
  let res;
  for (let i = 0; i < 12; i++) {
    const inn = s.innings[0] || { striker: A1, nonStriker: A2 };
    res = applyBall(s, ball(Math.floor(i / 6), { batter: inn.striker ?? A1, nonStriker: inn.nonStriker ?? A2, runs: 1 }));
  }
  assert.equal(res.inningsDone, true);
  assert.equal(s.innings[0].runs, 12);
  // Innings 2 chasing 13: one six + ... reaching 13 ends the match.
  const rng = mulberry32(1);
  while (s.status !== 'complete') applyBall(s, nextDelivery(s, rng));
  const second = s.innings[1];
  assert.equal(second.target, 13);
  assert.ok(second.runs >= 13 || second.legalBalls === 12 || second.wickets === 10);
  assert.match(s.result, /won by|tied/);
});

test('simulated matches obey cricket invariants and replay identically', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const m = { ...match, oversPerInnings: 6 };
    const s = newMatchState(m, seed);
    const rng = mulberry32(seed);
    const balls = [];
    while (s.status !== 'complete') {
      const d = nextDelivery(s, rng);
      balls.push(d);
      applyBall(s, d);
      for (const inn of s.innings) {
        assert.ok(inn.legalBalls <= 36, 'never more than 6 overs');
        assert.ok(inn.wickets <= 10, 'never more than 10 wickets');
        for (const o of inn.overs) assert.ok(o.legalBalls <= 6, 'never more than 6 legal balls an over');
        const bowled = inn.bowlers.reduce((t, b) => t + b.legalBalls, 0);
        assert.equal(bowled, inn.legalBalls);
        const batRuns = inn.batters.reduce((t, b) => t + b.runs, 0);
        const extras = inn.extras.wd + inn.extras.nb + inn.extras.b + inn.extras.lb;
        assert.equal(batRuns + extras, inn.runs, 'batter runs + extras = total');
      }
      const overs = s.innings.at(-1).overs;
      for (let i = 1; i < overs.length; i++) assert.notEqual(overs[i].bowler, overs[i - 1].bowler, 'no consecutive overs');
    }
    // Rebuilding from stored balls gives the same scorecard (the API relies on this).
    const replayed = stateFromBalls(m, seed, balls);
    assert.deepEqual(fullScorecard(replayed), fullScorecard(s));
  }
});
