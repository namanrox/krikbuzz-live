// G2: AI innings summary with 3 highlights, generated when an innings ends.
// Deterministic highlights are always computed; the LLM only rewrites them and is guarded.
import { llmAvailable, llmChat, parseJsonReply } from './llm.js';
import { ungroundedNumbers } from './guard.js';

export function inningsFacts(facts, number) {
  const inn = facts.innings.find((i) => i.number === number);
  if (!inn) return null;
  const batted = inn.batters.filter((b) => b.balls > 0 || b.dismissal !== 'not out');
  const topBat = [...batted].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topBowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;
  const bigOver = [...inn.runsPerOver].sort((a, b) => b.runs - a.runs)[0] || null;
  return {
    innings: number,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    score: inn.score,
    overs: inn.overs,
    runRate: inn.runRate,
    target: inn.target,
    result: number === 2 ? facts.result : null,
    nextTarget: number === 1 ? inn.runs + 1 : null,
    topBatter: topBat && { name: topBat.name, runs: topBat.runs, balls: topBat.balls, fours: topBat.fours, sixes: topBat.sixes },
    topBowler: topBowl && { name: topBowl.name, wickets: topBowl.wickets, runs: topBowl.runs, overs: topBowl.overs },
    biggestOver: bigOver && { over: bigOver.over, runs: bigOver.runs, bowler: bigOver.bowler },
    totalSixes: inn.batters.reduce((s, b) => s + b.sixes, 0),
    totalFours: inn.batters.reduce((s, b) => s + b.fours, 0),
    extras: inn.extras.total,
  };
}

export function fallbackSummary(f) {
  const summary =
    f.innings === 1
      ? `${f.battingTeam} posted ${f.score} in ${f.overs} overs at ${f.runRate} an over. ${f.bowlingTeam} need ${f.nextTarget} to win.`
      : `${f.battingTeam} finished on ${f.score} in ${f.overs} overs chasing ${f.target}. ${f.result}.`;
  const highlights = [];
  if (f.topBatter) highlights.push(`${f.topBatter.name} top-scored with ${f.topBatter.runs} off ${f.topBatter.balls} balls.`);
  if (f.topBowler) highlights.push(`${f.topBowler.name} returned ${f.topBowler.wickets}/${f.topBowler.runs} from ${f.topBowler.overs} overs.`);
  if (f.biggestOver) highlights.push(`Over ${f.biggestOver.over} was the costliest, going for ${f.biggestOver.runs} runs off ${f.biggestOver.bowler}.`);
  highlights.push(`${f.totalFours} fours and ${f.totalSixes} sixes in the innings.`);
  return { summary, highlights: highlights.slice(0, 3) };
}

const SYSTEM = `You write a short cricket innings recap for fans, using ONLY the JSON facts.
Every number you write must appear in the facts. Do not invent players, shots or statistics.
Reply with JSON only: {"summary": "2 sentences", "highlights": ["...", "...", "..."]} (exactly 3 highlights, one sentence each).`;

export async function generateInningsSummary(facts, number) {
  const f = inningsFacts(facts, number);
  if (!f) return null;
  const base = { innings: number, battingTeam: f.battingTeam, score: f.score, overs: f.overs };
  const fallback = fallbackSummary(f);
  if (llmAvailable('background')) {
    try {
      const reply = await llmChat(
        [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: JSON.stringify(f) },
        ],
        { maxTokens: 260, temperature: 0.4, json: true, timeoutMs: 8000, priority: 'background' },
      );
      const out = parseJsonReply(reply);
      const texts = [out.summary, ...(out.highlights || [])];
      if (
        typeof out.summary === 'string' &&
        Array.isArray(out.highlights) &&
        out.highlights.length === 3 &&
        texts.every((t) => typeof t === 'string' && t.length < 300 && ungroundedNumbers(t, f).length === 0)
      ) {
        return { ...base, summary: out.summary, highlights: out.highlights, source: 'ai' };
      }
    } catch (err) {
      console.warn('[summary] LLM failed:', err.message);
    }
  }
  return { ...base, ...fallback, source: 'template' };
}
