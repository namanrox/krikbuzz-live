// Contract tests: run against a live server (local or deployed).
//   BASE_URL=http://localhost:4000 npm run test:contract
//   BASE_URL=https://your-app.example.com ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run test:contract
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const WS_BASE = BASE.replace(/^http/, 'ws');
const ADMIN = { email: process.env.ADMIN_EMAIL || 'admin@krikbuzz.dev', password: process.env.ADMIN_PASSWORD || 'Admin@12345' };

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json };
}

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
async function newFan(name = 'Test Fan') {
  const email = `fan-${uniq()}@example.com`;
  const res = await api('/api/auth/signup', { method: 'POST', body: { email, password: 'secret123', name } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...res.body, email };
}

function collectWs(url, ms) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.onmessage = (e) => messages.push(JSON.parse(e.data));
    ws.onerror = () => reject(new Error('ws error'));
    setTimeout(() => { ws.close(); resolve(messages); }, ms);
  });
}

let fan;
before(async () => {
  fan = await newFan();
});

test('GET /api/health', async () => {
  const res = await api('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

test('signup returns token + user (always a fan), duplicate email is 409', async () => {
  const email = `dup-${uniq()}@example.com`;
  const a = await api('/api/auth/signup', { method: 'POST', body: { email, password: 'secret123', name: 'Dup', role: 'admin' } });
  assert.equal(a.status, 201);
  assert.ok(a.body.token);
  assert.equal(a.body.user.email, email);
  assert.equal(a.body.user.role, 'fan', 'role in the body must be ignored');
  assert.equal(a.body.user.password_hash, undefined);
  const b = await api('/api/auth/signup', { method: 'POST', body: { email, password: 'secret123', name: 'Dup' } });
  assert.equal(b.status, 409);
});

test('login works, bad password is 401, bad token is 401', async () => {
  const ok = await api('/api/auth/login', { method: 'POST', body: { email: fan.email, password: 'secret123' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal(ok.body.user.role, 'fan');
  const bad = await api('/api/auth/login', { method: 'POST', body: { email: fan.email, password: 'wrong-pass' } });
  assert.equal(bad.status, 401);
  const badToken = await api('/api/auth/me', { token: 'not.a.token' });
  assert.equal(badToken.status, 401);
});

test('GET /api/matches lists the always-live demo match', async () => {
  const res = await api('/api/matches');
  assert.equal(res.status, 200);
  const demo = res.body.matches.find((m) => m.id === 'demo');
  assert.ok(demo);
  assert.equal(demo.status === 'live' || demo.status === 'complete', true);
});

test('balls?since returns every ball after seq, in order; a new ball arrives within 3 s', async () => {
  const all = await api('/api/matches/demo/balls?since=0');
  assert.equal(all.status, 200);
  const { balls } = all.body;
  assert.ok(balls.length > 0);
  balls.forEach((b, i) => {
    assert.equal(b.type, 'ball');
    assert.ok(Number.isInteger(b.seq));
    if (i) assert.equal(b.seq, balls[i - 1].seq + 1, 'no gaps');
  });
  const mid = balls[Math.floor(balls.length / 2)].seq;
  const since = await api(`/api/matches/demo/balls?since=${mid}`);
  assert.equal(since.body.balls[0].seq, mid + 1);
  assert.ok(since.body.balls.every((b) => b.seq > mid));

  const last = balls.at(-1).seq;
  await new Promise((r) => setTimeout(r, 3200));
  const next = await api(`/api/matches/demo/balls?since=${last}`);
  assert.ok(next.body.balls.length >= 1, 'simulator bowls at least one ball every 3 s');
  assert.equal((await api('/api/matches/demo/balls?since=abc')).status, 400);
  assert.equal((await api('/api/matches/nope/balls?since=0')).status, 404);
});

test('scoreboard: overs count legal balls only and run rate is correct', async () => {
  const { body } = await api('/api/matches/demo');
  const live = body.live;
  if (!live) return;
  assert.equal(live.overs, `${Math.floor(live.legalBalls / 6)}.${live.legalBalls % 6}`);
  const expected = live.legalBalls ? Math.round((live.runs * 600) / live.legalBalls) / 100 : 0;
  assert.equal(live.runRate, expected);
});

test('WebSocket: replays missed balls in order, then streams live ones', async () => {
  const { body } = await api('/api/matches/demo/balls?since=0');
  const lastSeq = body.balls.at(-1).seq;
  const since = Math.max(0, lastSeq - 5);
  const msgs = await collectWs(`${WS_BASE}/ws?matchId=demo&since=${since}`, 4000);
  const seqs = msgs.filter((m) => m.type === 'ball').map((m) => m.seq);
  assert.equal(seqs[0], since + 1, 'replay starts right after since');
  seqs.forEach((s, i) => i && assert.equal(s, seqs[i - 1] + 1, 'strictly increasing, no gaps, no duplicates'));
  assert.ok(seqs.at(-1) > lastSeq, 'received at least one live ball after the replay');
});

test('predictions: open over accepted once, duplicate 409, started over locked 423, auth required', async () => {
  const me = await newFan('Predictor');
  let { body } = await api('/api/matches/demo');
  let next = body.nextOver;
  let res;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!next) {
      await new Promise((r) => setTimeout(r, 3000));
      ({ body } = await api('/api/matches/demo'));
      next = body.nextOver;
      continue;
    }
    res = await api('/api/matches/demo/predictions', { method: 'POST', token: me.token, body: { innings: next.innings, over: next.over, bucket: '6-10' } });
    if (res.status === 201) break;
    ({ body } = await api('/api/matches/demo'));
    next = body.nextOver;
  }
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.prediction.bucket, '6-10');

  const dup = await api('/api/matches/demo/predictions', { method: 'POST', token: me.token, body: { innings: next.innings, over: next.over, bucket: '0-5' } });
  assert.ok([409, 423].includes(dup.status), `duplicate must be rejected, got ${dup.status}`);

  const balls = (await api('/api/matches/demo/balls?since=0')).body.balls;
  const lastBall = balls.at(-1);
  const locked = await api('/api/matches/demo/predictions', { method: 'POST', token: me.token, body: { innings: lastBall.innings, over: lastBall.over, bucket: '0-5' } });
  if (lastBall.score.status !== 'complete') assert.equal(locked.status, 423, JSON.stringify(locked.body));

  const bad = await api('/api/matches/demo/predictions', { method: 'POST', token: me.token, body: { innings: 1, over: 0, bucket: '7-9' } });
  assert.equal(bad.status, 400);
  const anon = await api('/api/matches/demo/predictions', { method: 'POST', body: { innings: 1, over: 0, bucket: '0-5' } });
  assert.equal(anon.status, 401);
});

test('leaderboard is public', async () => {
  const res = await api('/api/matches/demo/leaderboard');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.leaderboard));
});

test('chat: post requires auth, 6th message in 10 s is 429', async () => {
  const me = await newFan('Chatter');
  assert.equal((await api('/api/matches/demo/chat', { method: 'POST', body: { text: 'hi' } })).status, 401);
  for (let i = 0; i < 5; i++) {
    const ok = await api('/api/matches/demo/chat', { method: 'POST', token: me.token, body: { text: `Great over! #${i}` } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
  }
  const limited = await api('/api/matches/demo/chat', { method: 'POST', token: me.token, body: { text: 'one more' } });
  assert.equal(limited.status, 429);
});

test('chat: abuse is blocked with 422 and never stored', async () => {
  const me = await newFan('Troll');
  const res = await api('/api/matches/demo/chat', { method: 'POST', token: me.token, body: { text: 'you are an idiot umpire' } });
  assert.equal(res.status, 422);
  const recent = await api('/api/matches/demo/chat');
  assert.ok(!recent.body.messages.some((m) => m.text === 'you are an idiot umpire'));
});

test('chat messages are pushed over the WebSocket', async () => {
  const me = await newFan('Live Chatter');
  const text = `ws-check-${uniq()}`;
  // Wait for the socket to open before posting (TLS handshakes to a remote host take a while),
  // then allow for AI moderation (its timeout is 2.5 s) before the message is fanned out.
  const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('ws error'));
  });
  const received = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 5000);
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'chat' && m.message.text === text) {
        clearTimeout(timer);
        resolve(true);
      }
    };
  });
  const post = await api('/api/matches/demo/chat', { method: 'POST', token: me.token, body: { text } });
  assert.equal(post.status, 201);
  const ok = await received;
  ws.close();
  assert.ok(ok, 'chat message was not pushed over the WebSocket within 5 s');
});

test('ask: grounded answer for top scorer; refusal for unknowable', async () => {
  const res = await api('/api/matches/demo/ask', { method: 'POST', body: { question: 'Who is the top scorer?' } });
  assert.equal(res.status, 200);
  assert.equal(typeof res.body.answer, 'string');
  assert.ok(res.body.answer.length > 0);
  const nope = await api('/api/matches/demo/ask', { method: 'POST', body: { question: 'What is the career average of the top scorer?' } });
  assert.equal(nope.status, 200);
  assert.match(nope.body.answer, /can only answer/i);
});

test('simulate is admin only', async () => {
  assert.equal((await api('/api/matches/demo/simulate', { method: 'POST', body: {} })).status, 401);
  assert.equal((await api('/api/matches/demo/simulate', { method: 'POST', token: fan.token, body: {} })).status, 403);
  const admin = await api('/api/auth/login', { method: 'POST', body: ADMIN });
  assert.equal(admin.status, 200, 'admin login (set ADMIN_EMAIL / ADMIN_PASSWORD)');
  assert.equal(admin.body.user.role, 'admin');
  const ok = await api('/api/matches/demo/simulate', { method: 'POST', token: admin.body.token, body: { action: 'step' } });
  assert.ok([200, 202].includes(ok.status));
});
