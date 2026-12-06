// Builds the director layer's model-facing text from the cinema atlas (docs/research/cinema-atlas, 6.12).
// The atlas is the single source of truth; this script copies only what the model may see:
//   - the core instruction (the fenced block in core.md);
//   - each light scheme's index line, card and status (light.md).
// Usage: node scripts/build-cinema.mjs <atlas dir>  → writes src/prompt-memos/cinema.json
// Statuses: 🧪 idea (never shipped) · 🔬 trial (only with direction 'cinematic-trial') · ✅ tested · 👍 approved.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-cinema.mjs <atlas dir>'); process.exit(1); }

const core = readFileSync(join(dir, 'core.md'), 'utf8').match(/```\n([\s\S]*?)```/)?.[1]?.trim();
if (!core || !core.includes('<index>')) throw new Error('core.md: fenced block with <index> not found');

const light = readFileSync(join(dir, 'light.md'), 'utf8');
const cards = [];
for (const part of light.split(/\n(?=### L\d+\.)/).slice(1)) {
  const id = part.match(/^### (L\d+)\./)?.[1];
  const index = part.match(/\*\*Указатель:\*\* `([^`]+)`/)?.[1];
  const card = part.match(/\*\*Карточка:\*\* `([^`]+)`/)?.[1];
  const st = part.match(/\*\*Статус:\*\* (\S+)/)?.[1] || '';
  const status = st.startsWith('👍') ? 'approved' : st.startsWith('✅') ? 'tested' : st.startsWith('🔬') ? 'trial' : 'idea';
  if (!id || !index || !card) throw new Error(`light.md: ${id || 'a scheme'} lacks an index line or a card`);
  if (status === 'idea') continue;
  cards.push({ id, index, card, status });
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'prompt-memos', 'cinema.json');
writeFileSync(out, `${JSON.stringify({ source: 'docs/research/cinema-atlas', built: new Date().toISOString().slice(0, 10), core, light: cards }, null, 2)}\n`);
console.log(`cinema.json: core ${core.split(/\s+/).length} words, ${cards.length} light cards (${cards.map((c) => `${c.id}:${c.status}`).join(' ')})`);
