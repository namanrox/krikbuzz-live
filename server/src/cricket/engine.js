// Generates the next delivery for the simulator. Pure apart from the injected rng,
// so tests can replay whole matches deterministically with a seed.
import { currentInnings } from './scorecard.js';
import { bowlersOf, KEEPER_INDEX } from './teams.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, weighted) {
  const total = weighted.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [value, w] of weighted) {
    r -= w;
    if (r < 0) return value;
  }
  return weighted[weighted.length - 1][0];
}

const LEGAL_OUTCOMES = [
  ['0', 32], ['1', 31], ['2', 8], ['3', 1], ['4', 12], ['6', 5], ['W', 8], ['lb', 2], ['b', 1],
];
const NO_BALL_RUNS = [[0, 50], [1, 30], [2, 8], [4, 9], [6, 3]];
const WICKET_KINDS = [['caught', 45], ['bowled', 25], ['lbw', 15], ['run out', 8], ['stumped', 7]];
const WIDE_P = 0.03;
const NO_BALL_P = 0.015;

export function nextDelivery(state, rng = Math.random) {
  const inn = currentInnings(state);
  const over = Math.floor(inn.legalBalls / 6);
  const fieldingSquad = state.squads[inn.bowlingTeam];
  const bowlers = bowlersOf(fieldingSquad);
  const bowler = bowlers[over % bowlers.length]; // rotation: never the same bowler twice in a row

  const base = {
    type: 'ball',
    matchId: state.matchId,
    edition: state.edition,
    innings: inn.number,
    over,
    ballInOver: (inn.legalBalls % 6) + 1,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    batter: inn.striker,
    nonStriker: inn.nonStriker,
    bowler,
    legal: true,
    runs: 0,
    extras: 0,
    extraType: null,
    wicket: null,
  };

  const r = rng();
  if (r < WIDE_P) return { ...base, legal: false, extraType: 'wd', extras: 1 };
  if (r < WIDE_P + NO_BALL_P) {
    return { ...base, legal: false, extraType: 'nb', extras: 1, runs: pick(rng, NO_BALL_RUNS) };
  }

  const outcome = pick(rng, LEGAL_OUTCOMES);
  switch (outcome) {
    case 'W': {
      const kind = pick(rng, WICKET_KINDS);
      let fielder = null;
      let playerOut = inn.striker;
      if (kind === 'caught') fielder = fieldingSquad[Math.floor(rng() * fieldingSquad.length)];
      if (kind === 'stumped') fielder = fieldingSquad[KEEPER_INDEX];
      if (kind === 'run out') {
        fielder = fieldingSquad[Math.floor(rng() * fieldingSquad.length)];
        if (rng() < 0.3) playerOut = inn.nonStriker;
      }
      return { ...base, wicket: { kind, playerOut, fielder } };
    }
    case 'lb':
    case 'b':
      return { ...base, extraType: outcome, extras: 1 };
    default:
      return { ...base, runs: Number(outcome) };
  }
}
