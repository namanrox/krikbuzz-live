'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

const SUGGESTIONS = ['Who is the top scorer?', 'Best bowling figures?', 'What do they need to win?', 'How many sixes so far?', 'Who got out last?'];

const SOURCE_LABEL = {
  rules: 'From match data',
  ai: 'AI · verified against match data',
  refusal: "Can't answer from the data",
};

function getRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export default function AskMatch({ matchId }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => setVoiceSupported(Boolean(getRecognition())), []);

  async function ask(q) {
    const value = (q ?? question).trim();
    if (!value || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api(`/api/matches/${matchId}/ask`, { method: 'POST', body: { question: value } });
      setHistory((h) => [{ q: value, ...res, id: Date.now() }, ...h].slice(0, 10));
      setQuestion('');
      if (speak && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.answer));
      }
    } catch (err) {
      setError(err.status === 429 ? 'Too many questions, wait a few seconds.' : err.message);
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    const Recognition = getRecognition();
    if (!Recognition) return;
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const rec = new Recognition();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const transcript = Array.from(e.results).map((r) => r[0].transcript).join('');
      setQuestion(transcript);
      if (e.results[e.results.length - 1].isFinal) ask(transcript);
    };
    rec.onerror = (e) => setError(e.error === 'not-allowed' ? 'Microphone permission denied.' : `Voice error: ${e.error}`);
    rec.onend = () => {
      setListening(false);
      inputRef.current?.focus();
    };
    recognitionRef.current = rec;
    setListening(true);
    setSpeak(true);
    rec.start();
  }

  return (
    <section className="card" aria-label="Ask the match">
      <h2>Ask the match</h2>
      <p className="muted small">Answers come only from this match&apos;s recorded balls. If the data can&apos;t answer, it says so.</p>
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <label htmlFor="ask-input" className="sr-only">
          Your question
        </label>
        <input
          id="ask-input"
          ref={inputRef}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Listening…' : 'e.g. Who is the top scorer?'}
          maxLength={300}
          autoComplete="off"
        />
        {voiceSupported && (
          <button
            type="button"
            className={`btn btn-icon ${listening ? 'btn-listening' : ''}`}
            onClick={toggleVoice}
            aria-pressed={listening}
            aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
            title="Ask by voice"
          >
            🎙️
          </button>
        )}
        <button className="btn btn-primary" disabled={loading || !question.trim()}>
          {loading ? 'Thinking…' : 'Ask'}
        </button>
      </form>
      <div className="suggestions" role="group" aria-label="Suggested questions">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" className="btn btn-ghost small" onClick={() => ask(s)} disabled={loading}>
            {s}
          </button>
        ))}
      </div>
      {voiceSupported && (
        <label className="small muted toggle">
          <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read answers aloud
        </label>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div aria-live="polite">
        {history.length === 0 && !loading && <p className="muted empty">Ask anything about this match&apos;s scorecard.</p>}
        {history.map((h) => (
          <article key={h.id} className="qa">
            <p className="qa-q">
              <strong>Q:</strong> {h.q}
            </p>
            <p className="qa-a">{h.answer}</p>
            <span className={`pill ${h.source === 'refusal' ? 'pill-muted' : ''}`}>{SOURCE_LABEL[h.source] || h.source}</span>
          </article>
        ))}
      </div>
    </section>
  );
}
