# Krikbuzz Live — Architecture

## 1. Diagram

```mermaid
flowchart LR
  subgraph Clients["Fans (mobile web / PWA)"]
    C1[Next.js client<br/>static export + service worker]
  end

  subgraph Instance1["API instance A (leader)"]
    API1[Express REST<br/>auth · matches · predictions · chat · ask]
    WS1[WebSocket hub /ws]
    SIM[Ball simulator<br/>1 ball / 2.5 s]
    Q[Async side-effects<br/>commentary · scoring · summary · push]
  end

  subgraph Instance2["API instance B (follower)"]
    API2[Express REST]
    WS2[WebSocket hub /ws]
  end

  PG[(PostgreSQL<br/>users · balls · predictions<br/>chat · summaries)]
  R[(Redis pub/sub<br/>+ rate-limit ZSETs)]
  LLM[[LLM provider<br/>Groq / OpenRouter / Gemini]]

  C1 -- HTTPS --> API1 & API2
  C1 <-- "WSS ?matchId&since" --> WS1 & WS2
  SIM -- "1. INSERT ball (seq) in tx" --> PG
  SIM -- "2. PUBLISH match:demo" --> R
  R -- fan-out --> WS1 & WS2
  SIM --> Q --> LLM
  Q -- "commentary / leaderboard / summary events" --> R
  API1 & API2 --> PG
  API1 & API2 -- "chat events, admin control" --> R
  WS1 & WS2 -- "replay since seq" --> PG
  SIM -. "pg_try_advisory_lock (leader election)" .- PG
```

Without `REDIS_URL` the bus is an in-process EventEmitter and everything runs in one process. That's the same code with a different transport.

## 2. Components

| Component | File(s) | Responsibility |
|---|---|---|
| Cricket state machine | `server/src/cricket/scorecard.js` | Pure `applyBall(state, ball)`. Every scorecard (API, simulator, tests) is derived by replaying stored balls, so there is one source of truth |
| Delivery generator | `server/src/cricket/engine.js` | Weighted random outcomes (dots, runs, boundaries, wides, no-balls, byes, 5 dismissal types), bowler rotation, seedable RNG |
| Simulator | `server/src/sim/simulator.js` | One ball every `BALL_INTERVAL_MS` (fixed cadence). Assigns `seq` inside a transaction, publishes, then fires side effects. Loops forever (new *edition* when a match ends) |
| Leader election | `server/src/sim/leader.js` | Postgres session advisory lock: exactly one simulator across N instances, automatic failover |
| WebSocket hub | `server/src/ws.js` | Rooms per match, replay-then-live handover, seq de-duplication, heartbeat, slow-consumer cut-off |
| Bus | `server/src/lib/bus.js` | Local EventEmitter or Redis pub/sub; payload serialised once and forwarded verbatim |
| Predictions | `server/src/predictionStore.js`, `cricket/predictions.js` | Lock window, insert under row lock, scoring per over, leaderboard |
| AI | `server/src/ai/*` | Commentary, moderation, Ask the match, innings summaries, grounding guard, circuit breaker |
| Client | `web/` | Next.js static export served by Express (one origin). `useLiveMatch` hook owns the socket, replay and offline snapshot |

## 3. Data model

```
users              (id PK, email UNIQUE(lower), password_hash, name, role CHECK fan|admin, created_at)
matches            (id PK, title, team_a, team_b, squads JSONB, overs_per_innings,
                    status, edition, edition_start_seq, last_seq,
                    cur_innings, cur_over, over_done, innings_done, result)        ← live position, updated with every ball
balls              (match_id, seq, edition, innings, over_no, data JSONB, commentary, commentary_source, created_at)
                    PK (match_id, seq)   INDEX (match_id, edition, seq)
predictions        (id, match_id, edition, user_id, innings, over_no, bucket CHECK, points NULL until scored, created_at, scored_at)
                    UNIQUE (match_id, edition, user_id, innings, over_no)          ← "one prediction per fan per over"
over_results       (match_id, edition, innings, over_no, runs, bucket)  PK all four
chat_messages      (id, match_id, user_id, text, created_at)  INDEX (match_id, id DESC)
innings_summaries  (match_id, edition, innings, data JSONB)
push_subscriptions (endpoint PK, match_id, user_id, subscription JSONB)
settings           (key PK, value JSONB)                                         ← generated VAPID keys
```

Key decisions:

- **`seq` is per match, monotonic, never reused**, even across the demo's looping editions. `since=<seq>` is always a plain index range scan, and a client never sees a reset.
- **A ball row stores the full event**, including the score *after* that ball. Replayed balls are byte-for-byte what live clients received, so the scoreboard is "correct to the ball" even mid-replay.
- **The scorecard is derived, not stored.** Rebuilding an edition (≤ ~80 balls) takes microseconds and is memoised per `last_seq`.
- `over` is **0-based everywhere** (ball messages and the predictions API), so the UI shows `over + 1`.

## 4. Key flows

### 4.1 A ball's life (≤ 1 s budget; measured p99 ≈ 5–8 ms)

1. Simulator generates a delivery and applies it to in-memory state.
2. One transaction: `SELECT last_seq … FOR UPDATE` on the match row, `INSERT` the ball with `seq = last_seq + 1`, and `UPDATE` the match's live position.
3. After commit: `PUBLISH` once. Each instance's hub forwards the same string to every socket in the room.
4. Only then, asynchronously: commentary queue, prediction scoring (if the over ended), innings summary (if the innings ended), wicket push. **None of these can delay the feed.**

### 4.2 How a reconnecting fan gets missed balls (walkthrough Q1)

The client always remembers the last `seq` it applied and reconnects to `/ws?matchId=demo&since=<lastSeq>` (exponential backoff with jitter, plus immediately on the browser's `online` event).

On the server (`ws.js`):

1. The socket is **added to the room first**, in *buffering* mode, so live events are queued, not sent.
2. All balls with `seq > since` are streamed from Postgres in pages of 500, in order.
3. The buffer is flushed, skipping any ball with `seq ≤ lastSent`.
4. The socket switches to pass-through. Every ball is still checked `seq > lastSent`.

Joining before reading closes the race: a ball committed during the replay is either in the DB read, in the buffer, or both, never neither. The client adds a second safety net: duplicates are ignored, and if it ever sees `seq > last + 1` it drops the socket and reconnects with `since`, so the server fills the hole. The REST equivalent is `GET /balls?since=`. A slow consumer (> 1 MB buffered) is disconnected and catches up the same way.

### 4.3 Prediction locking

`POST /predictions` runs in a transaction that reads the match row `FOR SHARE`, while each ball insert holds it `FOR UPDATE`. A prediction and the first ball of an over are therefore serialised: either the prediction commits first (accepted), or it sees the over has started (`423 Locked`). The unique index makes double predictions impossible even under concurrent requests (`409`). When an over ends (6 legal balls, or the innings ends mid-over), one `UPDATE … SET points = CASE bucket …` scores everyone (10 exact, 3 adjacent bucket, 0 otherwise). The new top 20 are then pushed over the socket.

### 4.4 How we stop the AI from inventing stats (walkthrough Q2)

1. **The model never does arithmetic or retrieval.** All numbers come from code: the scorecard is replayed from stored balls and condensed into a `facts` JSON (`cricket/facts.js`).
2. **Rules before the model.** Common questions (top scorer, best bowler, score, run rate, required rate, sixes, fours, extras, last wicket, who's batting or bowling, result, a player's figures) are answered by deterministic code over those facts. The LLM is only used for the long tail.
3. **Facts-only prompting.** The model gets the facts and the question (marked as data, so prompt injection is ignored), `temperature: 0`, JSON output with an explicit `answerable` flag.
4. **Output verification (`ai/guard.js`).** Every number in the answer, including number words like "three" or "fifty", must exist in the facts. A rounded decimal is allowed only if it rounds from a real fact. Player names must be among the players in the facts. Any failure leads to a refusal, never a guess. *(Tested: a mock model claiming "a 999-run partnership" is rejected.)*
5. **Scope filter.** Career stats, other matches, the future, weather and betting are refused before any model call.
6. **Commentary** gets only the current ball's JSON. It goes through the same number check plus consistency checks (no "wicket" on a non-wicket, no "six" unless it was a six), with a template fallback.
7. **Innings summaries** are built from deterministic highlights. The LLM may rephrase them, but every sentence is number-checked.

### 4.5 Chat

Rate limit first (5 per 10 s per user: a sliding window in a Redis sorted set, updated atomically by a Lua script, so it's correct across instances). Then moderation: an instant local filter (profanity and slurs in English and Hinglish, masked and spaced-out spellings, directed insults, threats), then an LLM classifier for subtler abuse. A blocked message gets `422` and is never stored or broadcast. If the LLM is down, the local verdict stands, so chat keeps working.

## 5. Trade-offs

| Decision | Why | Cost |
|---|---|---|
| Raw `ws` instead of Socket.IO | The contract's tests speak plain WebSocket JSON frames, which Socket.IO's framing would break | We wrote our own reconnect/backoff (about 40 lines) |
| Single simulator writer (leader lock) | Trivially gap-free `seq`, no distributed counter | Failover pause of up to ~2 s when the leader dies |
| Postgres as the replay log | One durable source of truth; `since` = index range scan | Replay load lands on the DB (see §6) |
| Scorecard derived from balls | Can't drift from the feed; trivial to test | Recompute per new ball (memoised; tiny) |
| Next.js static export served by Express | One origin → no CORS, cookies or mixed content; one deploy | No SSR (not needed for a live client-side app) |
| JWT in `localStorage` | Matches the Bearer contract; simple | XSS-readable. Mitigated by no `dangerouslySetInnerHTML` and React escaping; httpOnly cookies would be next |
| Rules engine before LLM for Q&A | Correct, instant, free for the most common questions | Phrasing is less flexible |
| Score snapshot embedded in each ball | Replays are self-contained and correct to the ball | ~600 bytes per message |
| Free hosting (Render free + Supabase free, one instance) | No cost; the live link stays up | No Redis or second instance live (G1 is shown with `docker compose`). Possible ~1 min cold start if the keep-alive misses. Balls older than 20 loops are pruned (`KEEP_EDITIONS`), so a fan away longer than that reloads the current match instead of replaying |

## 6. What breaks first at 100,000 fans (walkthrough Q3)

Rough numbers: 100k sockets, one ball every 2.5 s, which means 40k messages/s outbound for balls, plus the same again for commentary.

1. **Reconnect storms hit Postgres first.** If a node restarts or mobile networks flap, tens of thousands of clients replay `since` at once, each running a range query on `balls`. The pool (20 connections) saturates, and live fan-out from that instance stalls behind it.
   *Fix:* serve replays from an in-memory ring buffer of the last few thousand balls per match (or Redis Streams `XRANGE`), and only hit Postgres for very old `since`. Jittered backoff is already in the client.
2. **Per-instance socket and CPU limits.** One Node process handles maybe 20–50k idle sockets, but `JSON.stringify` is already done once per event, and the per-socket `send` and TLS cost dominates. *Fix:* more hub instances behind a load balancer (Redis already makes this work), sticky sessions not required, raise `ulimit -n`, and terminate TLS at the edge.
3. **Chat fan-out is O(fans²).** 100k people chatting can't be broadcast to 100k people. *Fix:* shard chat into rooms of ~1k, sample or slow-mode the global stream, and batch messages into 250 ms frames.
4. **Prediction bursts.** Everyone predicts in the same few seconds between overs (writes) and the leaderboard is a `GROUP BY` over all predictions per over. *Fix:* keep the leaderboard in a Redis sorted set (`ZINCRBY` on scoring), queue prediction writes, and partition `predictions` by match.
5. **LLM costs and rate limits.** (Already handled at small scale: interactive calls have priority, background commentary runs only when someone is watching and stops before the quota's reserve, and HTTP 429 `Retry-After` is honoured.) Commentary is per ball (not per fan), so it's fine. Q&A per fan isn't: cache answers per `(question intent, last_seq)` (the rules engine already answers most questions without a model), and apply per-IP limits (already 30/min).
6. **Redis pub/sub** is fire-and-forget and single-threaded. At this scale, move to Redis Streams or NATS, with one fan-out channel per match shard.

The design already makes the hub stateless (any instance can serve any fan, and gaps heal through `since`), so most of these are capacity changes rather than redesigns.
