'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { BUCKETS } from '@/lib/cricket';
import { useAuth } from './AuthProvider';

const sameOver = (p, o) => o && p.edition === o.edition && p.innings === o.innings && p.over === o.over;

export default function Predictions({ matchId, matchEdition, nextOver, overEvents, lastOver }) {
  const { token, user, ready } = useAuth();
  const [mine, setMine] = useState({ status: 'idle', items: [] });
  const [submitting, setSubmitting] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const load = useCallback(async () => {
    if (!token) return;
    setMine((m) => ({ ...m, status: m.items.length ? 'ready' : 'loading' }));
    try {
      const r = await api(`/api/matches/${matchId}/predictions/me`, { token });
      setMine({ status: 'ready', items: r.predictions });
    } catch (err) {
      setMine((m) => ({ ...m, status: 'error', error: err.message }));
    }
  }, [matchId, token]);

  useEffect(() => {
    load();
  }, [load, overEvents]);

  useEffect(() => setFeedback(null), [nextOver?.innings, nextOver?.over, nextOver?.edition]);

  if (!ready) return <p className="muted">Loading…</p>;
  if (!user) {
    return (
      <section className="card" aria-label="Predictions">
        <h2>Predict the next over</h2>
        <p>Guess how many runs the next over will go for. 10 points for the right bucket, 3 for the one next to it.</p>
        <Link className="btn btn-primary" href={`/login/?next=${encodeURIComponent(`/match/?id=${matchId}`)}`}>
          Log in to play
        </Link>
      </section>
    );
  }

  const existing = mine.items.find((p) => sameOver(p, nextOver));

  async function predict(bucket) {
    if (!nextOver) return;
    setSubmitting(bucket);
    setFeedback(null);
    try {
      const { prediction } = await api(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token,
        body: { innings: nextOver.innings, over: nextOver.over, bucket },
      });
      setMine((m) => ({ ...m, items: [prediction, ...m.items] }));
      setFeedback({ kind: 'ok', text: `Locked in ${bucket} for over ${nextOver.over + 1}. Good luck!` });
    } catch (err) {
      const text =
        err.status === 423 ? 'Too late: that over has already started. Try the next one.'
          : err.status === 409 ? 'You have already predicted this over.'
            : err.message;
      setFeedback({ kind: 'error', text });
      if (err.status === 409) load();
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <section aria-label="Predictions" className="stack">
      <div className="card">
        <h2>Predict the next over</h2>
        {nextOver ? (
          <>
            <p className="muted">
              {nextOver.edition > matchEdition ? 'Next match · ' : ''}Innings {nextOver.innings} · Over {nextOver.over + 1}. Locks when
              its first ball is bowled.
            </p>
            <div className="bucket-row" role="group" aria-label={`Runs in over ${nextOver.over + 1}`}>
              {BUCKETS.map((b) => (
                <button
                  key={b}
                  type="button"
                  className={`btn bucket ${existing?.bucket === b ? 'bucket-picked' : ''}`}
                  aria-pressed={existing?.bucket === b}
                  disabled={Boolean(existing) || submitting !== null}
                  onClick={() => predict(b)}
                >
                  <span className="bucket-runs">{b}</span>
                  <span className="small muted">runs</span>
                  {submitting === b && <span className="small">Saving…</span>}
                </button>
              ))}
            </div>
            {existing && !feedback && <p className="small">Your pick for this over: <strong>{existing.bucket}</strong></p>}
          </>
        ) : (
          <p className="muted">The final over is underway. Predictions reopen for the next match.</p>
        )}
        {feedback && (
          <p className={feedback.kind === 'error' ? 'error-text' : 'ok-text'} role={feedback.kind === 'error' ? 'alert' : 'status'}>
            {feedback.text}
          </p>
        )}
        {lastOver && (
          <p className="small muted">
            Last over (#{lastOver.over + 1}): {lastOver.runs} runs, so the bucket was <strong>{lastOver.bucket}</strong>.
          </p>
        )}
      </div>

      <div className="card">
        <h3>Your predictions</h3>
        {mine.status === 'loading' && <p className="muted">Loading…</p>}
        {mine.status === 'error' && <p className="error-text">Couldn&apos;t load your predictions. {mine.error}</p>}
        {mine.status === 'ready' && mine.items.length === 0 && <p className="muted">No predictions yet: pick a bucket above.</p>}
        {mine.items.length > 0 && (
          <table className="table">
            <caption className="sr-only">Your predictions and points</caption>
            <thead>
              <tr>
                <th scope="col">Over</th>
                <th scope="col">Pick</th>
                <th scope="col">Actual</th>
                <th scope="col" className="num">Pts</th>
              </tr>
            </thead>
            <tbody>
              {mine.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    Inn {p.innings} · {p.over + 1}
                  </td>
                  <td>{p.bucket}</td>
                  <td>{p.actualRuns != null ? `${p.actualRuns} (${p.actualBucket})` : '…'}</td>
                  <td className="num">{p.points ?? 'Pending'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
