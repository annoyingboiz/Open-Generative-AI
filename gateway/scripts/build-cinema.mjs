// Builds the director layer's model-facing text from the cinema atlas (docs/research/cinema-atlas, 6.12).
// The atlas is the single source of truth; this script copies only what the model may see:
//   - the core instruction (the fenced block in core.md);
//   - each light scheme's index line, card, status and selection words (light.md).
// Usage: node scripts/build-cinema.mjs <atlas dir> [out file]  → writes src/prompt-memos/cinema.json by default
// Statuses: 🧪 idea (never shipped) · 🔬 trial (only with direction 'cinematic-trial') · ✅ tested · 👍 approved.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-cinema.mjs <atlas dir>'); process.exit(1); }

const read = (f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
const core = read('core.md').match(/```\n([\s\S]*?)```/)?.[1]?.trim();
if (!core || (core.match(/<index>/g) || []).length !== 1) throw new Error('core.md: a fenced block with exactly one <index> is required');

const light = read('light.md');
const cards = [];
const seen = new Set();
const headings = (light.match(/^### /gm) || []).length;
const parts = `\n${light}`.split(/\n(?=### L\d+\.)/).slice(1);
if (parts.length !== headings) throw new Error('light.md: every ### heading must be a scheme (### L<n>. …)');
for (const part of parts) {
  const id = part.match(/^### (L\d+)\./)?.[1];
  const index = part.match(/\*\*Указатель:\*\* `([^`]+)`/)?.[1];
  const card = part.match(/\*\*Карточка:\*\* `([^`]+)`/)?.[1];
  const all = (part.match(/\*\*Слова:\*\* `([^`]+)`/)?.[1] || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  const words = all.filter((w) => !w.startsWith('-'));
  const not = all.filter((w) => w.startsWith('-')).map((w) => w.slice(1).trim()).filter(Boolean);
  const st = part.match(/\*\*Статус:\*\* (\S+)/)?.[1] || '';
  const status = st.startsWith('👍') ? 'approved' : st.startsWith('✅') ? 'tested' : st.startsWith('🔬') ? 'trial' : st.startsWith('🧪') ? 'idea' : null;
  if (!id || !index || !card || !status) throw new Error(`light.md: ${id || 'a scheme'} lacks an index line, a card or a known status (🧪 🔬 ✅ 👍)`);
  if (seen.has(id)) throw new Error(`light.md: ${id} appears twice`);
  seen.add(id);
  if (status === 'idea') continue;
  if (!words.length) throw new Error(`light.md: ${id} has no selection words (**Слова:** \`…\`)`);
  if (new Set(all).size !== all.length) throw new Error(`light.md: ${id} repeats a selection word`);
  cards.push({ id, index, card, status, words, not });
}

if (!cards.length) throw new Error('light.md: no tested, approved or trial cards');
const out = process.argv[3] || join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'prompt-memos', 'cinema.json');
writeFileSync(out, `${JSON.stringify({ source: 'docs/research/cinema-atlas', built: new Date().toISOString().slice(0, 10), core, light: cards }, null, 2)}\n`);
console.log(`cinema.json: core ${core.split(/\s+/).length} words, ${cards.length} light cards (${cards.map((c) => `${c.id}:${c.status}`).join(' ')})`);
