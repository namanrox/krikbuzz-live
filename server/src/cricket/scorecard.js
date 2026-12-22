// Pure cricket state machine. The scorecard is always DERIVED by replaying stored balls
// through applyBall(), so the API, the simulator and the tests share one source of truth.

export const MAX_WICKETS = 10;

const round2 = (n) => Math.round(n * 100) / 100;

export function oversString(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs, legalBalls) {
  return legalBalls === 0 ? 0 : round2((runs * 6) / legalBalls);
}

/** Odd editions: team A bats first; even editions swap, so the looping demo varies. */
export function battingOrder(match, edition) {
  return edition % 2 === 1 ? [match.teamA, match.teamB] : [match.teamB, match.teamA];
}

export function newMatchState(match, edition = 1) {
  return {
    matchId: match.id,
    edition,
    oversPerInnings: match.oversPerInnings,
    squads: match.squads,
    battingOrder: battingOrder(match, edition),
    status: 'live',
    result: null,
    winner: null,
    innings: [],
  };
}

const newBatter = (name) => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: 'not out' });
const newBowler = (name) => ({ name, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 });

function newInnings(state, number) {
  const battingTeam = state.battingOrder[number - 1];
  const bowlingTeam = state.battingOrder[2 - number];
  const squad = state.squads[battingTeam];
  const first = state.innings[0];
  return {
    number,
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    deliveries: 0,
    extras: { wd: 0, nb: 0, b: 0, lb: 0 },
    batters: [newBatter(squad[0]), newBatter(squad[1])],
    bowlers: [],
    striker: squad[0],
    nonStriker: squad[1],
    nextBatter: 2,
    overs: [],
    fallOfWickets: [],
    target: number === 2 && first ? first.runs + 1 : null,
    complete: false,
  };
}

/** The innings the NEXT ball belongs to (opens innings 2 once innings 1 is complete). */
export function currentInnings(state) {
  let inn = state.innings[state.innings.length - 1];
  if (!inn) {
    inn = newInnings(state, 1);
    state.innings.push(inn);
  } else if (inn.complete && inn.number === 1) {
    inn = newInnings(state, 2);
    state.innings.push(inn);
  }
  return inn;
}

function findOrAdd(list, name, make) {
  let item = list.find((x) => x.name === name);
  if (!item) {
    item = make(name);
    list.push(item);
  }
  return item;
}

/** Runs physically run between the wickets (decides strike rotation). */
function runsRun(ball) {
  switch (ball.extraType) {
    case 'wd': return Math.max(0, ball.extras - 1);
    case 'nb': return ball.runs;
    case 'b':
    case 'lb': return ball.extras;
    default: return ball.runs;
  }
}

export function ballLabel(ball) {
  if (ball.wicket) return 'W';
  switch (ball.extraType) {
    case 'wd': return ball.extras > 1 ? `${ball.extras}wd` : 'wd';
    case 'nb': return ball.runs ? `nb+${ball.runs}` : 'nb';
    case 'b': return `${ball.extras}b`;
    case 'lb': return `${ball.extras}lb`;
    default: return String(ball.runs);
  }
}

export function dismissalText(ball) {
  const w = ball.wicket;
  switch (w.kind) {
    case 'bowled': return `b ${ball.bowler}`;
    case 'lbw': return `lbw b ${ball.bowler}`;
    case 'caught': return w.fielder === ball.bowler ? `c & b ${ball.bowler}` : `c ${w.fielder} b ${ball.bowler}`;
    case 'stumped': return `st ${w.fielder} b ${ball.bowler}`;
    case 'run out': return `run out (${w.fielder})`;
    default: return w.kind;
  }
}

function swapStrike(inn) {
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
}

function finishMatch(state) {
  const [first, second] = state.innings;
  state.status = 'complete';
  if (second.runs >= second.target) {
    const left = MAX_WICKETS - second.wickets;
    state.winner = second.battingTeam;
    state.result = `${second.battingTeam} won by ${left} wicket${left === 1 ? '' : 's'}`;
  } else if (second.runs === first.runs) {
    state.result = 'Match tied';
  } else {
    const margin = first.runs - second.runs;
    state.winner = first.battingTeam;
    state.result = `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
  }
}

/**
 * Apply one delivery to the match state (mutates).
 * Ball shape: { innings, over, legal, batter, nonStriker, bowler, runs, extras, extraType, wicket }
 *  - runs: off the bat; extras: wides/no-ball penalty/byes/leg-byes
 *  - only legal deliveries count towards overs
 */
export function applyBall(state, ball) {
  if (state.status === 'complete') throw new Error('Match already complete');
  const inn = currentInnings(state);
  if (inn.number !== ball.innings) throw new Error(`Ball is for innings ${ball.innings}, expected ${inn.number}`);

  const total = ball.runs + ball.extras;
  inn.runs += total;
  inn.deliveries += 1;
  if (ball.extraType) inn.extras[ball.extraType] += ball.extras;

  const batter = findOrAdd(inn.batters, ball.batter, newBatter);
  findOrAdd(inn.batters, ball.nonStriker, newBatter);
  if (ball.extraType !== 'wd') batter.balls += 1; // a no-ball is still a ball faced
  batter.runs += ball.runs;
  if (ball.runs === 4) batter.fours += 1;
  if (ball.runs === 6) batter.sixes += 1;

  const bowler = findOrAdd(inn.bowlers, ball.bowler, newBowler);
  if (ball.legal) {
    bowler.legalBalls += 1;
    inn.legalBalls += 1;
  }
  if (ball.extraType === 'wd') bowler.wides += ball.extras;
  if (ball.extraType === 'nb') bowler.noBalls += 1;
  // Byes and leg-byes are not charged to the bowler.
  bowler.runs += ball.runs + (ball.extraType === 'wd' || ball.extraType === 'nb' ? ball.extras : 0);

  const over = (inn.overs[ball.over] ||= {
    over: ball.over, bowler: ball.bowler, runs: 0, legalBalls: 0, wickets: 0, deliveries: [],
  });
  over.runs += total;
  if (ball.legal) over.legalBalls += 1;
  over.deliveries.push(ballLabel(ball));

  inn.striker = ball.batter;
  inn.nonStriker = ball.nonStriker;
  if (runsRun(ball) % 2 === 1) swapStrike(inn);

  if (ball.wicket) {
    inn.wickets += 1;
    over.wickets += 1;
    if (ball.wicket.kind !== 'run out') bowler.wickets += 1;
    const out = findOrAdd(inn.batters, ball.wicket.playerOut, newBatter);
    out.out = true;
    out.dismissal = dismissalText(ball);
    inn.fallOfWickets.push({
      wicket: inn.wickets, runs: inn.runs, overs: oversString(inn.legalBalls), player: out.name,
    });
    const squad = state.squads[inn.battingTeam];
    const incoming = inn.wickets < MAX_WICKETS ? squad[inn.nextBatter] ?? null : null;
    if (incoming) {
      inn.nextBatter += 1;
      inn.batters.push(newBatter(incoming));
    }
    if (inn.striker === out.name) inn.striker = incoming;
    else inn.nonStriker = incoming;
  }

  const overComplete = ball.legal && over.legalBalls === 6;
  if (overComplete) swapStrike(inn);

  const maxBalls = state.oversPerInnings * 6;
  if (
    inn.wickets >= MAX_WICKETS ||
    inn.legalBalls >= maxBalls ||
    (inn.target != null && inn.runs >= inn.target)
  ) {
    inn.complete = true;
  }
  if (inn.complete && inn.number === 2) finishMatch(state);

  return {
    innings: inn.number,
    over: ball.over,
    overRuns: over.runs,
    // An over also "ends" when the innings ends mid-over (all out / target reached).
    overDone: overComplete || inn.complete,
    inningsDone: inn.complete,
    matchDone: state.status === 'complete',
  };
}

/** Compact live scoreboard after the latest ball; embedded in every ball message. */
export function snapshot(state) {
  const inn = state.innings[state.innings.length - 1];
  if (!inn) return null;
  const batterLine = (name) => {
    const b = name && inn.batters.find((x) => x.name === name);
    return b ? { name: b.name, runs: b.runs, balls: b.balls } : null;
  };
  const lastOver = inn.overs[inn.overs.length - 1];
  const bowler = lastOver && inn.bowlers.find((x) => x.name === lastOver.bowler);
  const ballsLeft = state.oversPerInnings * 6 - inn.legalBalls;
  const runsNeeded = inn.target != null ? Math.max(0, inn.target - inn.runs) : null;
  const first = inn.number === 2 ? state.innings[0] : null;
  return {
    innings: inn.number,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: oversString(inn.legalBalls),
    runRate: runRate(inn.runs, inn.legalBalls),
    target: inn.target,
    runsNeeded,
    ballsLeft,
    requiredRunRate: runsNeeded != null && ballsLeft > 0 ? round2((runsNeeded * 6) / ballsLeft) : null,
    striker: batterLine(inn.striker),
    nonStriker: batterLine(inn.nonStriker),
    bowler: bowler
      ? { name: bowler.name, overs: oversString(bowler.legalBalls), runs: bowler.runs, wickets: bowler.wickets }
      : null,
    thisOver: lastOver ? [...lastOver.deliveries] : [],
    inningsComplete: inn.complete,
    firstInnings: first
      ? { team: first.battingTeam, runs: first.runs, wickets: first.wickets, overs: oversString(first.legalBalls) }
      : null,
    status: state.status,
    result: state.result,
  };
}

/** Full scorecard for the UI and the "Ask the match" facts. */
export function fullScorecard(state) {
  return {
    edition: state.edition,
    status: state.status,
    result: state.result,
    winner: state.winner,
    oversPerInnings: state.oversPerInnings,
    innings: state.innings.map((inn) => ({
      number: inn.number,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: oversString(inn.legalBalls),
      legalBalls: inn.legalBalls,
      runRate: runRate(inn.runs, inn.legalBalls),
      target: inn.target,
      complete: inn.complete,
      extras: { ...inn.extras, total: inn.extras.wd + inn.extras.nb + inn.extras.b + inn.extras.lb },
      batters: inn.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.balls ? round2((b.runs * 100) / b.balls) : 0,
        dismissal: b.dismissal,
        atCrease: !b.out && (b.name === inn.striker || b.name === inn.nonStriker) && !inn.complete,
      })),
      bowlers: inn.bowlers.map((b) => ({
        name: b.name,
        overs: oversString(b.legalBalls),
        runs: b.runs,
        wickets: b.wickets,
        wides: b.wides,
        noBalls: b.noBalls,
        economy: runRate(b.runs, b.legalBalls),
      })),
      fallOfWickets: inn.fallOfWickets,
      runsPerOver: inn.overs.map((o) => ({ over: o.over + 1, runs: o.runs, wickets: o.wickets, bowler: o.bowler, deliveries: [...o.deliveries] })),
      striker: inn.complete ? null : inn.striker,
      nonStriker: inn.complete ? null : inn.nonStriker,
    })),
  };
}

export function stateFromBalls(match, edition, balls) {
  const state = newMatchState(match, edition);
  for (const ball of balls) applyBall(state, ball);
  return state;
}
