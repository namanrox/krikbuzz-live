'use client';

import { useEffect, useRef, useState } from 'react';

function chipClass(label) {
  if (label === 'W') return 'chip chip-wicket';
  if (label === '4') return 'chip chip-four';
  if (label === '6') return 'chip chip-six';
  if (/wd|nb|b|lb/.test(label)) return 'chip chip-extra';
  if (label === '0') return 'chip chip-dot';
  return 'chip';
}

/** Screen-reader announcements for the moments that matter (not every ball). */
function useAnnouncement(latestBall) {
  const [message, setMessage] = useState('');
  const lastSeq = useRef(null);
  useEffect(() => {
    if (!latestBall || latestBall.seq === lastSeq.current) return;
    const first = lastSeq.current === null;
    lastSeq.current = latestBall.seq;
    if (first) return;
    const s = latestBall.score;
    const score = `${s.battingTeam} ${s.runs} for ${s.wickets} after ${s.overs} overs.`;
    if (latestBall.wicket) setMessage(`Wicket! ${latestBall.wicket.playerOut} is out. ${score}`);
    else if (latestBall.runs === 6) setMessage(`Six by ${latestBall.batter}. ${score}`);
    else if (latestBall.runs === 4) setMessage(`Four by ${latestBall.batter}. ${score}`);
    else if (s.legalBalls % 6 === 0 && latestBall.legal) setMessage(`End of over. ${score}`);
    else if (s.status === 'complete') setMessage(`Match over. ${s.result}`);
  }, [latestBall]);
  return message;
}

export default function Scoreboard({ match, live, latestBall, stale, savedAt }) {
  const announcement = useAnnouncement(latestBall);

  if (!live) {
    return (
      <section className="card scoreboard" aria-label="Scoreboard">
        <p className="muted">Waiting for the first ball…</p>
      </section>
    );
  }

  const batters = [
    live.striker && { ...live.striker, onStrike: true },
    live.nonStriker && { ...live.nonStriker, onStrike: false },
  ].filter(Boolean);

  return (
    <section className="card scoreboard" aria-label="Scoreboard">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <div className="sb-teams">
        <span className="sb-innings">Innings {live.innings}</span>
        {match?.edition > 1 && <span className="muted small">Match #{match.edition}</span>}
      </div>
      <div className="sb-main">
        <h2 className="sb-team">{live.battingTeam}</h2>
        <p className="sb-score">
          <span className="sb-runs">
            {live.runs}/{live.wickets}
          </span>
          <span className="sb-overs">({live.overs} ov)</span>
        </p>
      </div>
      <p className="sb-rates">
        <span>
          CRR <strong>{live.runRate.toFixed(2)}</strong>
        </span>
        {live.target != null && (
          <>
            <span>
              Target <strong>{live.target}</strong>
            </span>
            {!live.inningsComplete && (
              <span>
                Need <strong>{live.runsNeeded}</strong> off <strong>{live.ballsLeft}</strong>
                {live.requiredRunRate != null && <> · RRR <strong>{live.requiredRunRate.toFixed(2)}</strong></>}
              </span>
            )}
          </>
        )}
      </p>
      {live.firstInnings && (
        <p className="muted small">
          {live.firstInnings.team} {live.firstInnings.runs}/{live.firstInnings.wickets} ({live.firstInnings.overs} ov)
        </p>
      )}

      {live.status === 'complete' ? (
        <p className="sb-result" role="status">
          🏆 {live.result}. Next match starts in a moment…
        </p>
      ) : live.inningsComplete ? (
        <p className="sb-result" role="status">
          Innings break: {live.bowlingTeam} need {live.runs + 1} to win.
        </p>
      ) : (
        <div className="sb-players">
          <ul className="sb-batters" aria-label="Batters at the crease">
            {batters.map((b) => (
              <li key={b.name}>
                <span>
                  {b.name}
                  {b.onStrike && <span aria-label="on strike"> *</span>}
                </span>
                <span className="mono">
                  {b.runs} ({b.balls})
                </span>
              </li>
            ))}
          </ul>
          {live.bowler && (
            <p className="sb-bowler">
              <span>🎯 {live.bowler.name}</span>
              <span className="mono">
                {live.bowler.wickets}/{live.bowler.runs} ({live.bowler.overs})
              </span>
            </p>
          )}
        </div>
      )}

      {live.thisOver?.length > 0 && (
        <div className="sb-over">
          <span className="muted small">This over</span>
          <ol className="chips" aria-label="Deliveries this over">
            {live.thisOver.map((label, i) => (
              <li key={i} className={chipClass(label)}>
                {label}
              </li>
            ))}
          </ol>
        </div>
      )}
      {stale && (
        <p className="banner banner-warn" role="status">
          Offline: showing the last saved scorecard{savedAt ? ` from ${new Date(savedAt).toLocaleTimeString()}` : ''}.
        </p>
      )}
    </section>
  );
}
