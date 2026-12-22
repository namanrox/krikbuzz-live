// Realtime check: N WebSocket clients on one match; every ball must reach every client within 1 s,
// and a client that drops for a few seconds must get every missed ball, in order, on reconnect.
//
//   node scripts/loadtest.js [--url ws://localhost:4000] [--clients 50] [--seconds 30] [--url2 ws://localhost:4001]
// --url2 spreads clients across two instances (G1: Redis pub/sub fan-out).
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []),
);
const URLS = [args.url || 'ws://localhost:4000', args.url2].filter(Boolean).map((u) => u.replace(/^http/, 'ws').replace(/\/$/, ''));
const CLIENTS = Number(args.clients || 50);
const SECONDS = Number(args.seconds || 30);
const MATCH = args.match || 'demo';

const clients = [];
const firstSeen = new Map(); // seq -> first receive time (ms)

function connect(i, since) {
  const base = URLS[i % URLS.length];
  const url = `${base}/ws?matchId=${MATCH}${since != null ? `&since=${since}` : ''}`;
  const c = clients[i] || { id: i, seqs: [], latencies: [], lastSeq: null };
  clients[i] = c;
  c.ws = new WebSocket(url);
  c.ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type !== 'ball') return;
    const now = Date.now();
    if (c.lastSeq != null && m.seq !== c.lastSeq + 1) c.gap = (c.gap || 0) + 1;
    c.lastSeq = m.seq;
    c.seqs.push(m.seq);
    if (!c.replaying) {
      if (!firstSeen.has(m.seq)) firstSeen.set(m.seq, now);
      c.latencies.push({ seq: m.seq, spread: now - firstSeen.get(m.seq), sinceBowled: now - m.ts });
    }
  };
  return new Promise((resolve, reject) => {
    c.ws.onopen = resolve;
    c.ws.onerror = reject;
  });
}

const pct = (arr, p) => (arr.length ? [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))] : 0);

async function main() {
  console.log(`Connecting ${CLIENTS} clients to ${URLS.join(' + ')} (match ${MATCH}) for ${SECONDS}s...`);
  await Promise.all(Array.from({ length: CLIENTS }, (_, i) => connect(i)));
  console.log('All connected.');

  // Midway: drop client 0 for 7 s, then reconnect with its last seq.
  setTimeout(async () => {
    const c = clients[0];
    c.ws.close();
    c.droppedAt = c.lastSeq;
    console.log(`Client 0 disconnected at seq ${c.lastSeq}`);
    await new Promise((r) => setTimeout(r, 7000));
    c.replaying = true;
    await connect(0, c.lastSeq);
    setTimeout(() => (c.replaying = false), 500);
    console.log(`Client 0 reconnected with since=${c.droppedAt}`);
  }, (SECONDS * 1000) / 3);

  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  for (const c of clients) c.ws.close();

  const seqs = [...firstSeen.keys()].sort((a, b) => a - b);
  // Only judge balls that every client could have seen live (exclude the edges).
  const judged = seqs.slice(1, -1);
  let missing = 0;
  for (const c of clients) {
    const got = new Set(c.seqs);
    for (const s of judged) if (!got.has(s)) missing++;
  }
  const all = clients.flatMap((c) => c.latencies.filter((l) => judged.includes(l.seq)));
  const spread = all.map((l) => l.spread);
  const bowled = all.map((l) => l.sinceBowled);
  const late = bowled.filter((v) => v > 1000).length;
  const c0 = clients[0];
  const gaps = clients.reduce((s, c) => s + (c.gap || 0), 0);

  console.log('\n=== Results ===');
  console.log(`balls observed          : ${seqs.length} (judged ${judged.length})`);
  console.log(`deliveries              : ${all.length} (expected ~${judged.length * CLIENTS})`);
  console.log(`missing deliveries      : ${missing}`);
  console.log(`sequence gaps           : ${gaps}`);
  console.log(`ball->client latency ms : p50 ${pct(bowled, 50)}  p95 ${pct(bowled, 95)}  p99 ${pct(bowled, 99)}  max ${Math.max(0, ...bowled)}`);
  console.log(`client spread ms        : p50 ${pct(spread, 50)}  p95 ${pct(spread, 95)}  max ${Math.max(0, ...spread)}`);
  console.log(`deliveries over 1 s     : ${late}`);
  console.log(`reconnect replay        : client 0 dropped at ${c0.droppedAt}, holds ${c0.seqs.length} balls, gaps ${c0.gap || 0}`);
  const pass = missing === 0 && gaps === 0 && late === 0;
  console.log(pass ? '\nPASS' : '\nFAIL');
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
