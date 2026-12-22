'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from './AuthProvider';

/** Visible to admins only; the server enforces the role on POST /simulate regardless. */
export default function AdminPanel({ matchId }) {
  const { user, token } = useAuth();
  const [status, setStatus] = useState(null);
  if (user?.role !== 'admin') return null;

  async function run(action) {
    setStatus(`Sending ${action}…`);
    try {
      await api(`/api/matches/${matchId}/simulate`, { method: 'POST', token, body: { action } });
      setStatus(`✓ ${action} sent`);
    } catch (err) {
      setStatus(`✗ ${err.message}`);
    }
  }

  return (
    <section className="card admin" aria-label="Admin simulator controls">
      <h2>Simulator (admin)</h2>
      <div className="row">
        {['step', 'pause', 'resume', 'reset'].map((a) => (
          <button key={a} type="button" className="btn btn-ghost small" onClick={() => run(a)}>
            {a}
          </button>
        ))}
      </div>
      {status && (
        <p className="small muted" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
