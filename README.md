# 🏏 Krikbuzz Live

A real-time cricket match centre: a live scoreboard, a ball-by-ball feed with AI commentary, over-by-over predictions with a live leaderboard, moderated fan chat, and **Ask the match** (grounded Q&A, by text or voice). A built-in simulator keeps the demo match `demo` live forever, with a ball every 2.5 s.

**Live link:** https://krikbuzz-live-puv7.onrender.com (match centre: https://krikbuzz-live-puv7.onrender.com/match/?id=demo)

| | |
|---|---|
| Web client | Next.js 16 (React 19), static export, mobile-first, PWA |
| API + WebSocket hub | Node 22+, Express 5, `ws` |
| Storage | PostgreSQL (users, balls, predictions, chat, summaries) |
| Scale-out | Redis pub/sub (G1), Postgres advisory-lock leader election for the simulator |
| AI | Any OpenAI-compatible provider: Groq, OpenRouter or Gemini (`LLM_PROVIDER`) |

The architecture, data model and trade-offs are in **[ARCHITECTURE.md](ARCHITECTURE.md)**.

---

## Quick start (local)

Prerequisites: Node 22+, PostgreSQL 14+. Redis is optional (only needed for the 2-instance setup).

```bash
# 1. database
createdb krikbuzz

# 2. config
cp .env.example server/.env        # then edit: JWT_SECRET, ADMIN_PASSWORD, LLM_API_KEY (optional)

# 3. build the web client (the API serves it from web/out)
cd web && npm install && npm run build && cd ..

# 4. run the API, WebSocket hub and simulator
cd server && npm install && npm start
# open http://localhost:4000  → Krikbuzz Live, match "demo" is already playing
```

The schema migrates itself on boot (`server/src/schema.sql`, idempotent). With no LLM key, every AI feature falls back to deterministic templates and rules, so the app is fully usable offline.

**Frontend hot reload:** run the API with `CORS_ORIGIN=http://localhost:3000`, then `cd web && cp .env.example .env.local && npm run dev`.

### Two instances + Redis (G1)

```bash
docker compose up --build             # postgres, redis, api1 on :4000, api2 on :4001
node server/scripts/loadtest.js --url ws://localhost:4000 --url2 ws://localhost:4001
```

Only one instance (the elected leader) runs the simulator. Every instance fans out every ball to its own sockets through Redis. Kill the leader and the other takes over within about 2 s.

## Environment

All variables are documented in [`.env.example`](.env.example). Real values live only in `server/.env` (git-ignored) or your host's secret store. **No secrets are committed.** In production the server refuses to start if `JWT_SECRET` or `ADMIN_PASSWORD` are left at their dev defaults. VAPID keys for web push are generated on first boot and stored in the database if you don't provide them.

## Test logins

| Role | Email | Password |
|---|---|---|
| Admin | `admin@krikbuzz.dev` | live: `admin123` · local: `Admin@12345` |
| Fan | `fan@krikbuzz.dev` | live: `demofan123` · local: `Fan@12345` |
| Fan | sign up with any email | — |

Reviewers: the admin panel (on the match page) has Step, Pause, Resume and Reset buttons for the live match. If you pause it, please press Resume afterwards so the match stays live for others. Signup can never create an admin: the role in the request body is ignored.

## Live deployment

The live link runs entirely on free plans. All four pieces must stay active for it to work:

| Service | What it does |
|---|---|
| [Render](https://render.com) (free web service, Frankfurt) | Runs the app: API, WebSocket hub, simulator and web client |
| [Supabase](https://supabase.com) (free Postgres, Frankfurt) | Stores users, balls, predictions, chat and summaries |
| [UptimeRobot](https://uptimerobot.com) (free monitor, every 5 min) | Calls `/api/health` so Render never puts the service to sleep (the app also pings itself every 10 min) |
| [Groq](https://console.groq.com) (free API key) | Powers AI commentary, Ask the match, moderation and innings summaries. When the daily free limit (~100 requests) runs out, the app uses template commentary, rule-based answers and a local word filter until it resets |

## API contract

All JSON. Auth is `Authorization: Bearer <token>`.

| Method & path | Auth | Notes |
|---|---|---|
| `GET /api/health` | – | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | – | `201 { token, user }`, `409` duplicate email |
| `POST /api/auth/login` `{email,password}` | – | `200 { token, user }`, `401` bad credentials |
| `GET /api/auth/me` | fan | current user (role re-read from DB) |
| `GET /api/matches` | – | `{ matches: [...] }` with live score |
| `GET /api/matches/:id` | – | match, live snapshot, full scorecard, `nextOver` open for predictions, innings summaries |
| `GET /api/matches/:id/balls?since=<seq>` | – | `{ balls: [...] }`: every ball with `seq > since`, ascending |
| `GET /api/matches/:id/scorecard` | – | full batting/bowling card |
| `WS /ws?matchId=<id>&since=<seq>` | – | replays every ball after `since` in order, then live. Messages: `ball`, `commentary`, `chat`, `over_complete`, `leaderboard`, `innings_summary` |
| `POST /api/matches/:id/predictions` `{innings, over, bucket}` | fan | `over` is 0-based (same as `ball.over`), bucket `0-5` \| `6-10` \| `11+`. `201`, `409` duplicate, `423` over already started |
| `GET /api/matches/:id/predictions/me` | fan | your picks + results |
| `GET /api/matches/:id/leaderboard` | – | `{ leaderboard: [{rank,name,points,...}] }` |
| `GET /api/matches/:id/chat` | – | last 50 messages |
| `POST /api/matches/:id/chat` `{text}` | fan | `201`, `429` (5 msgs / 10 s), `422` blocked by moderation |
| `POST /api/matches/:id/ask` `{question}` | – | `{ answer, source: rules\|ai\|refusal }` |
| `POST /api/matches/:id/simulate` `{action}` | **admin** | `step` \| `pause` \| `resume` \| `reset` \| `speed`. `202`, `401`/`403` for others |
| `GET /api/push/public-key`, `POST /api/push/subscribe` | – | wicket push notifications |
| `GET /api/stats` | – | instance id, leader flag, bus type, open sockets |

A ball message:

```json
{ "type": "ball", "seq": 812, "matchId": "demo", "edition": 4, "innings": 2, "over": 3, "ballInOver": 2,
  "legal": true, "batter": "Karthik Raman", "nonStriker": "Surya Narayanan", "bowler": "Dev Malhotra",
  "runs": 4, "extras": 0, "extraType": null, "wicket": null, "label": "4",
  "score": { "runs": 41, "wickets": 1, "legalBalls": 20, "overs": "3.2", "runRate": 12.3, "target": 58, ... },
  "ts": 1797876514168, "commentary": null }
```

## Feature status

| ID | Feature | Status |
|---|---|---|
| M1 | Auth (bcrypt + JWT), `fan`/`admin` roles enforced server-side | ✅ |
| M2 | Sequenced balls in Postgres; scorecard derived from balls (legal balls only for overs, correct run rate) | ✅ |
| M3 | WebSocket fan-out < 1 s (p99 ≈ 5 ms locally, 50 clients); gap-free reconnect replay | ✅ |
| M4 | Predictions: lock on first ball of the over (row-lock safe), one per fan per over, 10/3/0 scoring, live leaderboard | ✅ |
| M5 | Realtime chat, 5 msgs / 10 s sliding window (Redis Lua when scaled), local + AI moderation → 422 | ✅ |
| M6a | AI commentary per ball, async + bounded queue, guarded, template fallback | ✅ |
| M6b | Ask the match: rules engine first, LLM second with number-grounding check, refusals | ✅ |
| M7 | Responsive mobile UI, loading/empty/error/offline states, ARIA tabs, live regions, skip link, focus styles | ✅ |
| G1 | 2 instances via Redis pub/sub + leader election + failover | ✅ (`docker compose up`) |
| G2 | AI innings summary + 3 highlights at the end of each innings | ✅ |
| Bonus | Web Push for wickets | ✅ (needs HTTPS + notification permission) |
| Bonus | PWA, offline scorecard (service worker + saved snapshot) | ✅ |
| Bonus | Voice "Ask the match" (Web Speech API) + read-aloud answers | ✅ (Chrome/Edge/Safari) |

**LLM quota.** Per-ball commentary for an always-live match is roughly 35k calls a day, far beyond free tiers (Groq free is about 100 requests/day per model). So AI usage is prioritised: moderation and Ask always come first. Commentary and summaries use AI only while someone is watching and spare quota remains (`LLM_RESERVE_REQUESTS`, `LLM_BACKGROUND_RPM`), and fall back to template lines otherwise. On a paid tier every ball gets AI commentary. `GET /api/stats` shows the remaining quota.

Checked by hand on a phone against the live site (2026-12-23): live feed, wicket push alerts, voice Ask and the offline scorecard all work.

Known limitations: the simulator is the only data source (no real feed); the leaderboard is computed with SQL per over (fine for thousands of fans, see ARCHITECTURE.md for 100k); voice input depends on browser support.

## Tests

```bash
cd server
npm test                                            # unit: scorecard rules, simulator invariants, predictions,
                                                    #       guard, moderation, ask, rate limiter (27 tests)
BASE_URL=http://localhost:4000 npm run test:contract # contract: every required endpoint + WS replay (14 tests)
node scripts/loadtest.js --url ws://localhost:4000 --clients 50 --seconds 30
```

Contract tests and the load test run against any URL, including the deployed one (`BASE_URL=https://...`, `--url wss://...`). Set `ADMIN_EMAIL`/`ADMIN_PASSWORD` for the admin test.

Latest local results: 27/27 unit tests, 14/14 contract tests. Load test with 50 clients: 0 missing deliveries, 0 gaps, p99 5 ms, reconnect replay gap-free. Across 2 instances via Redis: p99 8 ms.

Live results (2026-12-23, https://krikbuzz-live-puv7.onrender.com): 14/14 contract tests. Load test with 50 clients over the internet: 0 missing deliveries, 0 gaps, ball-to-client p99 27 ms, 0 deliveries over 1 s, reconnect replay gap-free.

## Deploy

One Docker image serves the web client, the API and `/ws` on the same origin, so there are no CORS or mixed-content problems and it works in an incognito window.

### Free deployment: Render + Supabase (what the live link uses)

Everything runs on free plans; no card is needed.

| Piece | Free service | Why this one |
|---|---|---|
| App (API, `/ws`, simulator, client) | Render free web service, Docker, from [`render.yaml`](render.yaml) | Runs a long-lived Node process, so WebSockets and the simulator work. Vercel is serverless and can't hold sockets or run the simulator. |
| Postgres | Supabase free project | No monthly compute-hour cap: the simulator writes every 2.5 s, which would use up Neon's free hours in about 2 weeks. Render's free Postgres expires after 30 days. |
| Redis | not used | One instance runs over the in-process bus. The two-instance Redis setup (G1) is shown with `docker compose`. |

1. **Supabase:** create a project. Under Connect, copy the **Session pooler** URI (port 5432); Render has no IPv6, so the direct connection won't work. Put the database password into the URI.
2. **Render:** push the repo to GitHub. In Render, choose New → Blueprint and pick the repo; `render.yaml` sets everything up. When asked, fill in:
   - `DATABASE_URL`: the Supabase URI from step 1.
   - `ADMIN_PASSWORD` and `DEMO_FAN_PASSWORD`: the reviewer test logins.
   - `LLM_API_KEY`: your Groq key.
   - `JWT_SECRET`: generated by Render.
3. Wait for `/api/health` to return `{"status":"ok"}`, then run the contract tests and the load test against the URL (see [Tests](#tests)).
4. **Optional backup pinger:** add a free UptimeRobot monitor on `https://<app>.onrender.com/api/health` every 5 minutes.

**Free-tier behaviour, and the settings that handle it:**

- **Sleep:** Render stops a free service after 15 minutes with no traffic, which would stop the simulator. `KEEPALIVE=true` makes the leader call its own public URL every 10 minutes. One service running all month uses about 744 of the 750 free hours. If the service does go to sleep, the first visit wakes it in about a minute and the match resumes from the database.
- **Storage:** balls take about 50 MB a day, and Supabase's free plan allows 500 MB. `KEEP_EDITIONS=20` keeps only the last 20 match loops of balls, about 3 MB. Predictions, the leaderboard, chat and summaries are kept. A client whose missed balls were pruned reloads the current match instead of replaying.
- **Restarts:** Render restarts free instances from time to time. The simulator continues from the last stored ball, and clients reconnect and replay what they missed.

### Any other host

Deploy the `Dockerfile` as a web service. Set `NODE_ENV=production`, `DATABASE_URL`, `DATABASE_SSL=true` if the database needs it, `JWT_SECRET` (32+ random characters), `ADMIN_PASSWORD`, `DEMO_FAN_PASSWORD`, `LLM_PROVIDER` and `LLM_API_KEY`. Add `REDIS_URL` to run more than one instance. On a paid plan that never sleeps, you can leave out `KEEPALIVE` and `KEEP_EDITIONS`.

## AI usage log

AI tools were used during development as follows. All generated code was read, run and tested before being kept.

| Date | Tool | What it was used for | How it was verified |
|---|---|---|---|
| 2026-12-21 | Claude Code (Claude Opus 5.5) | Planned the architecture from the brief. Scaffolded the server (cricket state machine, simulator, WS hub, routes, AI guardrails), the Next.js client, tests, Docker and docs | Unit + contract tests, 50-client load test, 2-instance Redis test with leader failover, LLM paths exercised against a mock provider (fabricated numbers correctly rejected) |
| 2026-12-22 | Claude Code (Claude Opus 5.5) | Connected Groq; found the free-tier quota (about 100 requests/day) was starving moderation, so added priority/budget-aware LLM use. Fixed an Ask rule that answered a bowling question with the top scorer; added strike-rate/economy/dots/expensive-over rules | Real Groq calls: Hinglish abuse and threats blocked (422), open-ended answer checked against the scorecard, 27 unit tests |
| 2026-12-22 | Claude Code (Claude Opus 5.5) | Free deployment: picked Render + Supabase after checking the current free-tier limits, wrote `render.yaml`, added ball pruning (`KEEP_EDITIONS`) and a leader keep-alive, and made clients reload when a gap cannot be replayed | Local run with `KEEP_EDITIONS=2`: old editions pruned when the leader was elected, keep-alive ping OK, 27 unit tests, web build OK |
| 2026-12-23 | Claude Code (Claude Opus 5.5) | Set the Render region to match the database; ran contract tests, the 50-client load test and a fresh-profile browser check against the live site; made the chat WebSocket contract test wait for the socket to open (it failed intermittently over the internet) | Live: 14/14 contract tests, load test PASS (p99 27 ms, 0 gaps), demo fan login and live updates in a fresh Chrome profile, push/voice/offline checked by hand on a phone |

**AI inside the product** (runtime): one OpenAI-compatible model (default Groq `qwen/qwen3.8-27b` with hidden reasoning) for per-ball commentary, chat moderation, open-ended Q&A and innings summaries. The model never computes stats: all numbers come from code, and every number in its output is checked against the facts it was given (`server/src/ai/guard.js`).
