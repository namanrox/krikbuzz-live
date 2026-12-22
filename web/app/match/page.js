'use client';

import { Suspense, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import TopBar from '@/components/TopBar';
import Scoreboard from '@/components/Scoreboard';
import BallFeed from '@/components/BallFeed';
import Tabs from '@/components/Tabs';
import Predictions from '@/components/Predictions';
import Leaderboard from '@/components/Leaderboard';
import Chat from '@/components/Chat';
import AskMatch from '@/components/AskMatch';
import ScorecardView from '@/components/ScorecardView';
import PushToggle from '@/components/PushToggle';
import AdminPanel from '@/components/AdminPanel';
import { useLiveMatch } from '@/lib/useLiveMatch';

const TABS = [
  { id: 'live', label: 'Live', icon: '📡' },
  { id: 'predict', label: 'Predict', icon: '🎯' },
  { id: 'leaders', label: 'Leaders', icon: '🏆' },
  { id: 'chat', label: 'Chat', icon: '💬' },
  { id: 'ask', label: 'Ask', icon: '🤖' },
  { id: 'card', label: 'Scorecard', icon: '📋' },
];

function MatchCentre() {
  const params = useSearchParams();
  const matchId = params.get('id') || 'demo';
  const m = useLiveMatch(matchId);
  const [tab, setTab] = useState('live');
  const seenChat = useRef(0);
  if (tab === 'chat') seenChat.current = m.chatLive;
  const unread = tab === 'chat' ? 0 : m.chatLive - seenChat.current;

  if (m.status === 'loading') {
    return (
      <>
        <TopBar conn="connecting" />
        <main id="main" className="container" aria-busy="true">
          <div className="card skeleton-card">Loading match centre…</div>
          <div className="card skeleton-card tall" />
        </main>
      </>
    );
  }

  if (m.status === 'error') {
    return (
      <>
        <TopBar conn={m.conn} />
        <main id="main" className="container">
          <div className="card" role="alert">
            <h1>Couldn&apos;t open this match</h1>
            <p className="error-text">{m.error}</p>
            <p>
              <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                Try again
              </button>{' '}
              <Link href="/">Back to matches</Link>
            </p>
          </div>
        </main>
      </>
    );
  }

  const tabs = TABS.map((t) => (t.id === 'chat' ? { ...t, badge: unread } : t));

  return (
    <>
      <TopBar conn={m.conn} />
      <main id="main" className="container match">
        <div className="match-head">
          <h1 className="match-title">{m.match?.title}</h1>
          <PushToggle matchId={matchId} />
        </div>
        <Scoreboard match={m.match} live={m.live} latestBall={m.balls[0]} stale={m.stale} savedAt={m.savedAt} />
        <Tabs tabs={tabs} active={tab} onChange={setTab} />
        <div id={`tab-panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="panel" tabIndex={0}>
          {tab === 'live' && <BallFeed balls={m.balls} summaries={m.summaries} newMatchAt={m.newMatchAt} />}
          {tab === 'predict' && (
            <Predictions matchId={matchId} matchEdition={m.match?.edition} nextOver={m.nextOver} overEvents={m.overEvents} lastOver={m.lastOver} />
          )}
          {tab === 'leaders' && <Leaderboard leaderboard={m.leaderboard} />}
          {tab === 'chat' && <Chat matchId={matchId} messages={m.chat} />}
          {tab === 'ask' && <AskMatch matchId={matchId} />}
          {tab === 'card' && <ScorecardView matchId={matchId} lastSeq={m.lastSeq} />}
        </div>
        <AdminPanel matchId={matchId} />
      </main>
    </>
  );
}

export default function MatchPage() {
  return (
    <Suspense
      fallback={
        <main id="main" className="container">
          <div className="card skeleton-card">Loading match centre…</div>
        </main>
      }
    >
      <MatchCentre />
    </Suspense>
  );
}
