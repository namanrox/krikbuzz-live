import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketFor, pointsFor, nextOpenOver, checkPrediction } from '../../src/cricket/predictions.js';

const base = { status: 'live', edition: 1, curInnings: 1, curOver: -1, overDone: true, inningsDone: false, oversPerInnings: 6 };

test('bucketFor boundaries', () => {
  assert.equal(bucketFor(0), '0-5');
  assert.equal(bucketFor(5), '0-5');
  assert.equal(bucketFor(6), '6-10');
  assert.equal(bucketFor(10), '6-10');
  assert.equal(bucketFor(11), '11+');
  assert.equal(bucketFor(36), '11+');
});

test('pointsFor: 10 exact, 3 neighbouring bucket, 0 otherwise', () => {
  assert.equal(pointsFor('6-10', 8), 10);
  assert.equal(pointsFor('0-5', 8), 3);
  assert.equal(pointsFor('11+', 8), 3);
  assert.equal(pointsFor('11+', 2), 0);
  assert.equal(pointsFor('0-5', 14), 0);
  assert.equal(pointsFor('bogus', 3), 0);
});

test('before the first ball, over 0 is open', () => {
  assert.deepEqual(nextOpenOver(base), { edition: 1, innings: 1, over: 0 });
  assert.equal(checkPrediction(base, { innings: 1, over: 0 }).ok, true);
});

test('an over in progress is locked, the next one is open', () => {
  const m = { ...base, curOver: 2, overDone: false };
  const locked = checkPrediction(m, { innings: 1, over: 2 });
  assert.equal(locked.ok, false);
  assert.equal(locked.status, 423);
  assert.equal(checkPrediction(m, { innings: 1, over: 1 }).ok, false);
  assert.equal(checkPrediction(m, { innings: 1, over: 3 }).ok, true);
  assert.equal(checkPrediction(m, { innings: 2, over: 0 }).ok, true);
});

test('after the last over of innings 1 the chase opens', () => {
  const m = { ...base, curOver: 5, inningsDone: true };
  assert.deepEqual(nextOpenOver(m), { edition: 1, innings: 2, over: 0 });
  assert.equal(checkPrediction(m, { innings: 1, over: 5 }).ok, false);
});

test('during the final over of the chase nothing is open; after the match the next edition opens', () => {
  const lastOver = { ...base, curInnings: 2, curOver: 5, overDone: false };
  assert.equal(nextOpenOver(lastOver), null);
  assert.equal(checkPrediction(lastOver, { innings: 2, over: 5 }).status, 423);
  const done = { ...base, status: 'complete', curInnings: 2, curOver: 5, inningsDone: true };
  const res = checkPrediction(done, { innings: 1, over: 0 });
  assert.equal(res.ok, true);
  assert.equal(res.edition, 2);
});

test('invalid input is rejected with 400', () => {
  assert.equal(checkPrediction(base, { innings: 3, over: 0 }).status, 400);
  assert.equal(checkPrediction(base, { innings: 1, over: 6 }).status, 400);
  assert.equal(checkPrediction(base, { innings: 1, over: 1.5 }).status, 400);
});
