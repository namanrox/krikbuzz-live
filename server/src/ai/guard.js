// Grounding guard: every number an LLM writes must exist in the facts it was given.
// Integers must match exactly; a decimal like 8.3 may match a fact rounded to the same precision.

const NUMBER_WORDS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, century: 100,
};

export function numbersIn(text) {
  const out = [];
  for (const m of String(text).matchAll(/\d+(?:\.\d+)?/g)) out.push(m[0]);
  for (const m of String(text).toLowerCase().matchAll(/\b[a-z]+\b/g)) {
    if (m[0] in NUMBER_WORDS) out.push(String(NUMBER_WORDS[m[0]]));
  }
  return out;
}

export function factNumbers(value, set = new Set()) {
  if (typeof value === 'number' && Number.isFinite(value)) set.add(value);
  else if (typeof value === 'string') for (const n of String(value).matchAll(/\d+(?:\.\d+)?/g)) set.add(Number(n[0]));
  else if (Array.isArray(value)) for (const v of value) factNumbers(v, set);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) factNumbers(v, set);
  return set;
}

function grounded(token, facts) {
  const n = Number(token);
  if (facts.has(n)) return true;
  const decimals = token.includes('.') ? token.split('.')[1].length : 0;
  if (decimals === 0) return false;
  const f = 10 ** decimals;
  for (const v of facts) if (Math.round(v * f) / f === n) return true;
  return false;
}

/** Returns the numbers in `text` that are NOT backed by `facts` (empty array = grounded). */
export function ungroundedNumbers(text, facts, { allow = [] } = {}) {
  const set = facts instanceof Set ? new Set(facts) : factNumbers(facts);
  for (const a of allow) set.add(a);
  return numbersIn(text).filter((t) => !grounded(t, set));
}

/** Player-looking names in the text that are not part of the allowed list. */
export function unknownPlayers(text, allPlayers, allowedPlayers) {
  const allowed = new Set(allowedPlayers);
  return allPlayers.filter((p) => !allowed.has(p) && text.includes(p));
}
