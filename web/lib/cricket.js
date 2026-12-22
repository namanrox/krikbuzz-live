// Client copy of the server's prediction window rule (server/src/cricket/predictions.js).
// The server is authoritative; this only drives the UI between server round-trips.
export const BUCKETS = ['0-5', '6-10', '11+'];

export function positionFromBall(ball, oversPerInnings) {
  const s = ball.score;
  const overDone = s.inningsComplete || (ball.legal && s.legalBalls === (ball.over + 1) * 6);
  return {
    status: s.status,
    edition: ball.edition,
    curInnings: ball.innings,
    curOver: ball.over,
    overDone,
    inningsDone: s.inningsComplete,
    oversPerInnings,
  };
}

export function nextOpenOver(m) {
  if (m.status === 'complete') return { edition: m.edition + 1, innings: 1, over: 0 };
  if (m.curOver < 0) return { edition: m.edition, innings: m.curInnings || 1, over: 0 };
  if (m.inningsDone) return m.curInnings === 1 ? { edition: m.edition, innings: 2, over: 0 } : null;
  const next = m.curOver + 1;
  if (next < m.oversPerInnings) return { edition: m.edition, innings: m.curInnings, over: next };
  return m.curInnings === 1 ? { edition: m.edition, innings: 2, over: 0 } : null;
}

export function ballTone(ball) {
  if (ball.wicket) return 'wicket';
  if (ball.runs === 6) return 'six';
  if (ball.runs === 4) return 'four';
  if (ball.extraType) return 'extra';
  if (ball.runs === 0) return 'dot';
  return 'run';
}

export function describeBall(ball) {
  if (ball.wicket) return `Wicket! ${ball.wicket.playerOut} is out`;
  if (ball.extraType === 'wd') return 'Wide';
  if (ball.extraType === 'nb') return `No ball${ball.runs ? ` plus ${ball.runs}` : ''}`;
  if (ball.extraType === 'b') return `${ball.extras} bye`;
  if (ball.extraType === 'lb') return `${ball.extras} leg bye`;
  if (ball.runs === 0) return 'Dot ball';
  if (ball.runs === 4) return 'Four';
  if (ball.runs === 6) return 'Six';
  return `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;
}
