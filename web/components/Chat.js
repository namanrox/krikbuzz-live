'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from './AuthProvider';

const MAX = 280;

export default function Chat({ matchId, messages }) {
  const { token, user } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const listRef = useRef(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function send(e) {
    e.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError(null);
    try {
      await api(`/api/matches/${matchId}/chat`, { method: 'POST', token, body: { text: value } });
      setText('');
      stickRef.current = true;
    } catch (err) {
      if (err.status === 429) setError(`Easy there! Max 5 messages per 10 seconds. Try again in ${Math.ceil((err.body.retryAfterMs || 1000) / 1000)}s.`);
      else if (err.status === 422) setError('Message blocked by moderation. Keep it about the cricket, no abuse.');
      else if (err.status === 401) setError('Your session expired. Please log in again.');
      else setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card chat" aria-label="Fan chat">
      <h2>Fan chat</h2>
      <div
        ref={listRef}
        className="chat-list"
        role="log"
        aria-live="polite"
        aria-label="Chat messages"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {messages.length === 0 ? (
          <p className="muted empty">No messages yet. Say hello! 👋</p>
        ) : (
          messages.map((m) => (
            <p key={m.id} className={`chat-msg ${m.userId === user?.id ? 'chat-mine' : ''}`}>
              <strong>{m.name}</strong> <span className="muted small">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              <br />
              {m.text}
            </p>
          ))
        )}
      </div>
      {user ? (
        <form onSubmit={send} className="chat-form">
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <input
            id="chat-input"
            value={text}
            maxLength={MAX}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cheer your team…"
            autoComplete="off"
            aria-describedby="chat-help"
          />
          <button className="btn btn-primary" disabled={sending || !text.trim()}>
            {sending ? 'Sending…' : 'Send'}
          </button>
          <p id="chat-help" className="small muted chat-help">
            {text.length}/{MAX} · AI-moderated · 5 messages / 10 s
          </p>
        </form>
      ) : (
        <p>
          <Link href={`/login/?next=${encodeURIComponent(`/match/?id=${matchId}`)}`}>Log in</Link> to chat.
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
