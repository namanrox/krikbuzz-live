// Pure prediction rules: buckets, scoring and the lock window.

export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 points for the right bucket, 3 for the neighbouring bucket, 0 otherwise. */
export function pointsFor(predicted, actualRuns) {
  const p = BUCKETS.indexOf(predicted);
  const a = BUCKETS.indexOf(bucketFor(actualRuns));
  if (p < 0) return 0;
  if (p === a) return 10;
  if (Math.abs(p - a) === 1) return 3;
  return 0;
}

/**
 * The first over that has NOT started yet.
 * m = { status, edition, curInnings, curOver, overDone, inningsDone, oversPerInnings }
 * Returns { edition, innings, over } or null when nothing in this match is open
 * (e.g. the last over of the chase is in progress).
 */
export function nextOpenOver(m) {
  if (m.status === 'complete') return { edition: m.edition + 1, innings: 1, over: 0 };
  if (m.curOver < 0) return { edition: m.edition, innings: m.curInnings || 1, over: 0 };
  if (m.inningsDone) return m.curInnings === 1 ? { edition: m.edition, innings: 2, over: 0 } : null;
  const next = m.curOver + 1;
  if (next < m.oversPerInnings) return { edition: m.edition, innings: m.curInnings, over: next };
  return m.curInnings === 1 ? { edition: m.edition, innings: 2, over: 0 } : null;
}

/**
 * Is a prediction for (innings, over) allowed right now?
 * Any over from the next open one to the end of the match is open; anything that has started is locked.
 */
export function checkPrediction(m, { innings, over }) {
  if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
    return { ok: false, status: 400, code: 'invalid_innings', message: 'innings must be 1 or 2' };
  }
  if (!Number.isInteger(over) || over < 0 || over >= m.oversPerInnings) {
    return {
      ok: false, status: 400, code: 'invalid_over',
      message: `over must be an integer from 0 to ${m.oversPerInnings - 1} (0-based, same as ball.over)`,
    };
  }
  const open = nextOpenOver(m);
  if (!open) {
    return { ok: false, status: 423, code: 'prediction_locked', message: 'Predictions reopen when the next match starts' };
  }
  if (innings > open.innings || (innings === open.innings && over >= open.over)) {
    return { ok: true, edition: open.edition };
  }
  return {
    ok: false, status: 423, code: 'prediction_locked',
    message: `Over ${over + 1} of innings ${innings} has already started; predictions are locked`,
  };
}
