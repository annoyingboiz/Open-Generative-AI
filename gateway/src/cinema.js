// Director layer (6.12): the model-facing text built from the cinema atlas (docs/research/cinema-atlas) by
// scripts/build-cinema.mjs into prompt-memos/cinema.json. Only tested or approved cards are used; cards under test
// are added with the 'cinematic-trial' direction. Untested ideas never reach this file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompt-memos', 'cinema.json');
const CINEMA = JSON.parse(fs.readFileSync(FILE, 'utf8'));
export const DIRECTIONS = ['cinematic', 'cinematic-trial'];
const ALLOWED = { cinematic: ['tested', 'approved'], 'cinematic-trial': ['tested', 'approved', 'trial'] };

export function lightCards(direction) {
  const ok = Object.hasOwn(ALLOWED, direction) ? ALLOWED[direction] : null;
  return ok ? CINEMA.light.filter((c) => ok.includes(c.status)) : [];
}

const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Light schemes for one request (7.12): the cards whose selection words appear in the user's text, best match first,
// at most `max`. No match (or no text) → every card the direction allows, as before.
export function pickCards(direction, text, max = 3) {
  const cards = lightCards(direction);
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return cards;
  // Whole words or phrases only (Unicode letters and digits are word characters; "_" separates, so JSON keys like
  // bar_top still read as words). A word written "-night" in the atlas keeps the card out when the text has it.
  const has = (w) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}($|[^\\p{L}\\p{N}])`, 'u').test(t);
  const scored = cards
    .filter((c) => !(c.not || []).some(has))
    .map((c, i) => ({ c, i, n: (c.words || []).filter(has).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i);
  return scored.length ? scored.slice(0, max).map((x) => x.c) : cards;
}

// The core instruction with its LIGHT SCHEMES list filled in, or null when the direction is unknown.
// With the user's text only the schemes that fit it are listed (pickCards).
export function directorLayer(direction, text) {
  if (!Object.hasOwn(ALLOWED, direction)) return null;
  const list = pickCards(direction, text).map((c) => `- ${c.id}, for ${c.index}: ${c.card}`).join('\n');
  return CINEMA.core.replaceAll('<index>', list || '(none yet: use the rules above)');
}

export const wordCount = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
