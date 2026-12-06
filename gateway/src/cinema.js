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

// The core instruction with its LIGHT SCHEMES list filled in, or null when the direction is unknown.
export function directorLayer(direction) {
  if (!Object.hasOwn(ALLOWED, direction)) return null;
  const list = lightCards(direction).map((c) => `- ${c.id}, for ${c.index}: ${c.card}`).join('\n');
  return CINEMA.core.replaceAll('<index>', list || '(none yet: use the rules above)');
}

export const wordCount = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
