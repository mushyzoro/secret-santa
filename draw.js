// The draw: pure functions, no storage. People are indexes 0..n-1.
import { randomInt } from 'node:crypto';

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

function allowedLists(n, blocked) {
  const no = new Set(blocked.map(([a, b]) => key(a, b)));
  return Array.from({ length: n }, (_, g) =>
    Array.from({ length: n }, (_, r) => r).filter((r) => r !== g && !no.has(key(g, r))));
}

// Bipartite matching (augmenting paths). On failure, also returns the stuck group.
function match(allowed) {
  const n = allowed.length;
  const giverOf = new Array(n).fill(-1);
  for (const g of shuffle([...Array(n).keys()])) {
    const seenR = new Set();
    const seenG = new Set();
    const tryGive = (x) => {
      seenG.add(x);
      for (const r of shuffle([...allowed[x]])) {
        if (seenR.has(r)) continue;
        seenR.add(r);
        if (giverOf[r] === -1 || tryGive(giverOf[r])) { giverOf[r] = x; return true; }
      }
      return false;
    };
    // The visited givers can only give to the visited receivers, and there are too few.
    if (!tryGive(g)) return { ok: false, givers: [...seenG], receivers: [...seenR] };
  }
  const receiverOf = new Array(n);
  giverOf.forEach((g, r) => { receiverOf[g] = r; });
  return { ok: true, receiverOf };
}

/** Returns receiverOf[giver], or null when no valid draw exists. */
export function draw(n, blocked) {
  const allowed = allowedLists(n, blocked);
  const first = match(allowed);
  if (!first.ok) return null;
  // Rejection sampling makes every valid draw equally likely.
  const sets = allowed.map((a) => new Set(a));
  const perm = [...Array(n).keys()];
  for (let t = 0; t < 20000; t++) {
    shuffle(perm);
    if (perm.every((r, g) => sets[g].has(r))) return [...perm];
  }
  // Very tight rules: use the (random, not perfectly uniform) matching.
  return first.receiverOf;
}

const list = (names) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Plain-words explanation of why no draw exists, or null if one does. */
export function explain(names, blocked) {
  const n = names.length;
  const res = match(allowedLists(n, blocked));
  if (res.ok) return null;
  const givers = res.givers.map((i) => names[i]);
  const receivers = res.receivers.map((i) => names[i]);
  let why;
  if (!receivers.length) {
    why = `${list(givers)} can't give to anyone. Every other person is blocked.`;
  } else {
    why = `${list(givers)} can only give to ${list(receivers)}. That's ${givers.length} givers for `
      + `${receivers.length} ${receivers.length === 1 ? 'person' : 'people'}, so someone would miss out.`;
  }
  // Which single rules, if removed, would make the draw possible?
  const fixes = blocked.filter((_, i) =>
    match(allowedLists(n, blocked.filter((__, j) => j !== i))).ok);
  const ask = fixes.length
    ? `Remove any one of these rules: ${fixes.slice(0, 5).map(([a, b]) => `${names[a]} & ${names[b]}`).join('; ')}.`
    : `Removing one rule isn't enough. Remove a few rules involving ${list(givers.slice(0, 4))}.`;
  return { why, ask };
}
