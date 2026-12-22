'use client';

import { useAuth } from './AuthProvider';

export default function Leaderboard({ leaderboard }) {
  const { user } = useAuth();
  return (
    <section className="card" aria-label="Leaderboard">
      <h2>Leaderboard</h2>
      <p className="muted small">Updates live after every over.</p>
      {leaderboard.length === 0 ? (
        <div className="empty">
          <p>🏆 No points yet. Predict an over to get on the board.</p>
        </div>
      ) : (
        <table className="table">
          <caption className="sr-only">Prediction leaderboard</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Fan</th>
              <th scope="col" className="num">Exact</th>
              <th scope="col" className="num">Points</th>
            </tr>
          </thead>
          <tbody>
            {leaderboard.map((row) => (
              <tr key={row.userId} className={row.userId === user?.id ? 'row-me' : ''}>
                <td>{row.rank <= 3 ? ['🥇', '🥈', '🥉'][row.rank - 1] : row.rank}</td>
                <td>
                  {row.name}
                  {row.userId === user?.id && <span className="pill">You</span>}
                </td>
                <td className="num">{row.exact}</td>
                <td className="num">
                  <strong>{row.points}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
