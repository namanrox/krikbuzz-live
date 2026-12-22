'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export default function ScorecardView({ matchId, lastSeq }) {
  const [data, setData] = useState({ status: 'loading' });

  // Refresh at most once a second while the tab is open.
  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(() => {
      api(`/api/matches/${matchId}/scorecard`, { signal: controller.signal })
        .then((r) => setData({ status: 'ready', card: r.scorecard }))
        .catch((err) => {
          if (err.name !== 'AbortError') setData((d) => (d.card ? d : { status: 'error', error: err.message }));
        });
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [matchId, lastSeq]);

  if (data.status === 'loading') return <p className="muted card">Loading scorecard…</p>;
  if (data.status === 'error') return <p className="error-text card">Couldn&apos;t load the scorecard: {data.error}</p>;
  const { card } = data;
  if (!card.innings.length) return <p className="muted card empty">The scorecard fills in once the first ball is bowled.</p>;

  return (
    <section className="stack" aria-label="Full scorecard">
      {card.result && <p className="banner">🏆 {card.result}</p>}
      {card.innings.map((inn) => (
        <article key={inn.number} className="card">
          <h2>
            {inn.battingTeam}{' '}
            <span className="mono">
              {inn.runs}/{inn.wickets} ({inn.overs})
            </span>
          </h2>
          <p className="muted small">
            Innings {inn.number} · Run rate {inn.runRate.toFixed(2)}
            {inn.target ? ` · Target ${inn.target}` : ''}
          </p>
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">{inn.battingTeam} batting</caption>
              <thead>
                <tr>
                  <th scope="col">Batter</th>
                  <th scope="col" className="num">R</th>
                  <th scope="col" className="num">B</th>
                  <th scope="col" className="num">4s</th>
                  <th scope="col" className="num">6s</th>
                  <th scope="col" className="num">SR</th>
                </tr>
              </thead>
              <tbody>
                {inn.batters.map((b) => (
                  <tr key={b.name}>
                    <td>
                      <span className={b.atCrease ? 'strong' : ''}>{b.name}</span>
                      <br />
                      <span className="muted small">{b.dismissal}</span>
                    </td>
                    <td className="num strong">{b.runs}</td>
                    <td className="num">{b.balls}</td>
                    <td className="num">{b.fours}</td>
                    <td className="num">{b.sixes}</td>
                    <td className="num">{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small">
            Extras {inn.extras.total} (wd {inn.extras.wd}, nb {inn.extras.nb}, b {inn.extras.b}, lb {inn.extras.lb})
          </p>
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">{inn.bowlingTeam} bowling</caption>
              <thead>
                <tr>
                  <th scope="col">Bowler</th>
                  <th scope="col" className="num">O</th>
                  <th scope="col" className="num">R</th>
                  <th scope="col" className="num">W</th>
                  <th scope="col" className="num">Econ</th>
                </tr>
              </thead>
              <tbody>
                {inn.bowlers.map((b) => (
                  <tr key={b.name}>
                    <td>{b.name}</td>
                    <td className="num">{b.overs}</td>
                    <td className="num">{b.runs}</td>
                    <td className="num strong">{b.wickets}</td>
                    <td className="num">{b.economy.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {inn.fallOfWickets.length > 0 && (
            <p className="small muted">
              <strong>Fall of wickets:</strong>{' '}
              {inn.fallOfWickets.map((f) => `${f.runs}/${f.wicket} (${f.player}, ${f.overs})`).join(', ')}
            </p>
          )}
        </article>
      ))}
    </section>
  );
}
