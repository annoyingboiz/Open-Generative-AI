// Adds the findings of a paid test batch to the live knowledge base (Denis 12.12): the gateway reads
// DATA_DIR/seedance-kb/test-findings.json on its next search, no rebuild. Input: a JSON file {"records":[...]} in the
// shape of scripts/seedance-kb/mined-gates.json (text exactly as in the prompt, status ok|weak|fail, purpose, when,
// slots, topics, evidence, gate, cells) — written by the batch review (Codex + Claude) after measuring the clips.
// Usage (inside the gateway container): node scripts/seedance-kb/ingest-findings.mjs /path/to/findings.json
import fs from 'node:fs';
import path from 'node:path';
const src = process.argv[2];
if (!src) { console.error('usage: ingest-findings.mjs <findings.json>'); process.exit(2); }
const dst = process.env.KB_FINDINGS || path.join(process.env.DATA_DIR || '/data', 'seedance-kb', 'test-findings.json');
const add = JSON.parse(fs.readFileSync(src, 'utf8')).records || [];
const bad = add.filter((m) => !['ok', 'weak', 'fail'].includes(m.status) || !m.text || !m.purpose || !m.evidence);
if (bad.length) { console.error(`refused: ${bad.length} findings lack status/text/purpose/evidence`); process.exit(1); }
fs.mkdirSync(path.dirname(dst), { recursive: true });
const cur = fs.existsSync(dst) ? JSON.parse(fs.readFileSync(dst, 'utf8')) : { records: [] };
const key = (m) => `${m.text.trim().toLowerCase()}|${m.when || ''}`;
const byKey = new Map(cur.records.map((m) => [key(m), m]));
for (const m of add) byKey.set(key(m), { ...m, added: new Date().toISOString() }); // a newer verdict on the same wording wins
const out = { records: [...byKey.values()] };
fs.writeFileSync(`${dst}.part`, JSON.stringify(out, null, 1)); fs.renameSync(`${dst}.part`, dst);
console.log(`${add.length} findings in, ${out.records.length} in ${dst}`);
