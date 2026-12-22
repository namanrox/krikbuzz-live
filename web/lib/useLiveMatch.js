'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { api, wsUrl } from './api';
import { nextOpenOver, positionFromBall } from './cricket';

const FEED_SIZE = 150;
const CHAT_SIZE = 100;
const snapshotKey = (id) => `kb:snapshot:${id}`;

const initial = {
  status: 'loading', // loading | ready | error
  error: null,
  conn: 'connecting', // connecting | live | reconnecting | offline
  stale: false,
  savedAt: null,
  match: null,
  live: null,
  nextOver: null,
  balls: [],
  summaries: [],
  chat: [],
  leaderboard: [],
  lastSeq: 0,
  overEvents: 0,
  chatLive: 0, // count of messages received live (drives the unread badge)
  lastOver: null,
  newMatchAt: null,
};

function reducer(state, action) {
  switch (action.type) {
    case 'loaded': {
      const { detail, balls } = action;
      return {
        ...state,
        status: 'ready',
        error: null,
        stale: false,
        match: detail.match,
        live: detail.live,
        nextOver: detail.nextOver,
        summaries: detail.summaries || [],
        balls: [...balls].reverse().slice(0, FEED_SIZE),
        lastSeq: balls.length ? balls.at(-1).seq : detail.match.lastSeq,
      };
    }
    case 'snapshot':
      return { ...state, ...action.snapshot, status: 'ready', stale: true };
    case 'error':
      return { ...state, status: state.match ? state.status : 'error', error: action.error };
    case 'conn':
      return { ...state, conn: action.conn };
    case 'ball': {
      const ball = action.ball;
      if (ball.seq <= state.lastSeq) return state;
      const newEdition = state.match && ball.edition !== state.match.edition;
      const match = newEdition ? { ...state.match, edition: ball.edition, editionStartSeq: ball.seq } : state.match;
      return {
        ...state,
        stale: false,
        match: match ? { ...match, lastSeq: ball.seq, status: ball.score.status } : match,
        live: ball.score,
        lastSeq: ball.seq,
        balls: [ball, ...state.balls].slice(0, FEED_SIZE),
        nextOver: nextOpenOver(positionFromBall(ball, match?.oversPerInnings ?? 6)),
        summaries: newEdition ? [] : state.summaries,
        newMatchAt: newEdition ? ball.seq : state.newMatchAt,
      };
    }
    case 'commentary':
      return {
        ...state,
        balls: state.balls.map((b) => (b.seq === action.seq ? { ...b, commentary: action.text, commentarySource: action.source } : b)),
      };
    case 'chat-init':
      return { ...state, chat: action.messages };
    case 'chat': {
      if (state.chat.some((m) => m.id === action.message.id)) return state;
      return { ...state, chatLive: state.chatLive + 1, chat: [...state.chat, action.message].slice(-CHAT_SIZE) };
    }
    case 'leaderboard':
      return { ...state, leaderboard: action.leaderboard };
    case 'over':
      return { ...state, overEvents: state.overEvents + 1, lastOver: action.event };
    case 'summary':
      if (state.match && action.edition !== state.match.edition) return state;
      return {
        ...state,
        summaries: [...state.summaries.filter((s) => s.innings !== action.summary.innings), action.summary],
      };
    default:
      return state;
  }
}

export function useLiveMatch(matchId) {
  const [state, dispatch] = useReducer(reducer, initial);
  const lastSeqRef = useRef(0);
  const reloadRef = useRef(false);
  const loadRef = useRef(null);
  const wsRef = useRef(null);
  const retryRef = useRef({ attempt: 0, timer: null });
  const aliveRef = useRef(true);
  const stateRef = useRef(state);
  stateRef.current = state;

  const connect = useCallback(() => {
    if (!aliveRef.current) return;
    clearTimeout(retryRef.current.timer);
    wsRef.current?.close();
    const since = lastSeqRef.current;
    // since = last ball we hold: the server replays everything after it, in order, then goes live.
    const ws = new WebSocket(wsUrl(`/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`));
    wsRef.current = ws;
    dispatch({ type: 'conn', conn: retryRef.current.attempt ? 'reconnecting' : 'connecting' });

    ws.onopen = () => {
      retryRef.current.attempt = 0;
      dispatch({ type: 'conn', conn: 'live' });
    };
    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case 'ball':
          if (msg.seq <= lastSeqRef.current) return; // duplicate
          if (lastSeqRef.current > 0 && msg.seq > lastSeqRef.current + 1) {
            // Gap: the balls we lack are no longer stored (old editions are pruned on small
            // deployments), so replay cannot fill it. Reload the current edition from scratch.
            reloadRef.current = true;
            ws.close();
            return;
          }
          lastSeqRef.current = msg.seq;
          dispatch({ type: 'ball', ball: msg });
          break;
        case 'commentary':
          dispatch({ type: 'commentary', seq: msg.seq, text: msg.text, source: msg.source });
          break;
        case 'chat':
          dispatch({ type: 'chat', message: msg.message });
          break;
        case 'leaderboard':
          dispatch({ type: 'leaderboard', leaderboard: msg.leaderboard });
          break;
        case 'over_complete':
          dispatch({ type: 'over', event: msg });
          break;
        case 'innings_summary':
          dispatch({ type: 'summary', summary: msg.summary, edition: msg.edition });
          break;
        default:
          break;
      }
    };
    ws.onclose = () => {
      if (wsRef.current !== ws || !aliveRef.current) return;
      if (reloadRef.current && loadRef.current) {
        reloadRef.current = false;
        loadRef.current();
        return;
      }
      const attempt = ++retryRef.current.attempt;
      // Exponential backoff with jitter, capped at 10 s, so 100k fans don't reconnect in lock-step.
      const delay = Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)) * (0.5 + Math.random() / 2);
      dispatch({ type: 'conn', conn: navigator.onLine ? 'reconnecting' : 'offline' });
      retryRef.current.timer = setTimeout(connect, delay);
    };
  }, [matchId]);

  useEffect(() => {
    aliveRef.current = true;
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      try {
        const detail = await api(`/api/matches/${encodeURIComponent(matchId)}`, { signal });
        const from = Math.max(detail.match.editionStartSeq - 1, detail.match.lastSeq - 80, 0);
        const { balls } = await api(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${from}`, { signal });
        lastSeqRef.current = balls.length ? balls.at(-1).seq : detail.match.lastSeq;
        dispatch({ type: 'loaded', detail, balls });
        api(`/api/matches/${encodeURIComponent(matchId)}/chat`, { signal })
          .then((r) => dispatch({ type: 'chat-init', messages: r.messages }))
          .catch(() => {});
        api(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, { signal })
          .then((r) => dispatch({ type: 'leaderboard', leaderboard: r.leaderboard }))
          .catch(() => {});
      } catch (err) {
        if (err.name === 'AbortError') return;
        // Offline (or API down): fall back to the last saved scorecard.
        let snap = null;
        try {
          snap = JSON.parse(localStorage.getItem(snapshotKey(matchId)) || 'null');
        } catch {
          /* ignore */
        }
        if (snap) {
          lastSeqRef.current = snap.lastSeq;
          dispatch({ type: 'snapshot', snapshot: snap });
        } else {
          dispatch({ type: 'error', error: err.status === 404 ? 'This match does not exist.' : err.message });
          if (err.status === 404) return;
        }
      }
      connect();
    }
    loadRef.current = load;
    load();

    const onOnline = () => {
      retryRef.current.attempt = 0;
      if (stateRef.current.status !== 'ready' || stateRef.current.stale) load();
      else connect();
    };
    const onOffline = () => dispatch({ type: 'conn', conn: 'offline' });
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      aliveRef.current = false;
      controller.abort();
      clearTimeout(retryRef.current.timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [matchId, connect]);

  // Persist a small snapshot for the offline scorecard (PWA bonus).
  useEffect(() => {
    if (state.status !== 'ready' || state.stale || !state.match) return;
    const snap = {
      match: state.match,
      live: state.live,
      nextOver: state.nextOver,
      summaries: state.summaries,
      balls: state.balls.slice(0, 30),
      lastSeq: state.lastSeq,
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(snapshotKey(matchId), JSON.stringify(snap));
    } catch {
      /* storage full: ignore */
    }
  }, [matchId, state.lastSeq, state.status, state.stale, state.match, state.live, state.nextOver, state.summaries, state.balls]);

  return { ...state, dispatch };
}
