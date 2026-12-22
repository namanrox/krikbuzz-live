'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import TopBar from '@/components/TopBar';
import { api } from '@/lib/api';

export default function Home() {
  const [state, setState] = useState({ status: 'loading', matches: [] });

  useEffect(() => {
    let alive = true;
    const load = () =>
      api('/api/matches')
        .then((r) => alive && setState({ status: 'ready', matches: r.matches }))
        .catch((err) => alive && setState((s) => (s.matches.length ? s : { status: 'error', matches: [], error: err.message })));
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <>
      <TopBar />
      <main id="main" className="container">
        <section className="hero">
          <h1>Every ball, the second it happens.</h1>
          <p className="muted">Live scores, AI commentary, over-by-over predictions, fan chat, and a match you can ask questions.</p>
        </section>

        <h2 className="section-title">Matches</h2>
        {state.status === 'loading' && (
          <div className="card skeleton-card" aria-busy="true">
            Loading matches…
          </div>
        )}
        {state.status === 'error' && (
          <p className="card error-text" role="alert">
            Couldn&apos;t load matches: {state.error}
          </p>
        )}
        {state.status === 'ready' && state.matches.length === 0 && <p className="card empty">No matches right now.</p>}
        <ul className="match-list">
          {state.matches.map((m) => (
            <li key={m.id}>
              <Link href={`/match/?id=${encodeURIComponent(m.id)}`} className="card match-card">
                <div className="match-card-top">
                  <span className={`status status-${m.status}`}>{m.status === 'live' ? '● LIVE' : m.status}</span>
                  <span className="muted small">{m.oversPerInnings} overs a side</span>
                </div>
                <h3>{m.title}</h3>
                {m.score ? (
                  <p className="match-card-score">
                    <strong>{m.score.battingTeam}</strong>{' '}
                    <span className="mono">
                      {m.score.runs}/{m.score.wickets} ({m.score.overs})
                    </span>
                    {m.score.result && <span className="muted small"> · {m.score.result}</span>}
                  </p>
                ) : (
                  <p className="muted">Starting soon</p>
                )}
                <span className="link-cta">Open match centre →</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
