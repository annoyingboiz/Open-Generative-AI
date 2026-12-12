#!/usr/bin/env node
// Builds the Seedance knowledge base (Denis 11.12, design Codex x237): everything we collected about how Seedance 2.5
// follows words — official guides, provider pages, Dreamina skills and canvases, our lexicon and rules, the cinema atlas,
// and our paid tests — as records with topics, source and status. Deterministic; rebuild with:
//   node gateway/scripts/build-seedance-kb.mjs --research-root <docs/research> [--runs <gate-runs.json>] --output gateway/src/seedance-kb/kb.json
// Higgsfield is excluded entirely as a source of words (owner's decision).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TOPICS, topicsOf } from '../src/seedance-kb/topics.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = arg('--research-root');
const RUNS = arg('--runs');
const OUT = arg('--output', path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'seedance-kb', 'kb.json'));
const CURATION = path.join(path.dirname(new URL(import.meta.url).pathname), 'seedance-kb', 'curation.json');
if (!ROOT) { console.error('--research-root is required'); process.exit(2); }

const EXCLUDED = /(?:sources\/01b-|sources\/05|higgsfield|hf-pilot|studio-map\.md|higgsfield-map\.md)/i;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const records = [];
const seen = new Map();
const clean = (t) => String(t || '').replace(/\\([*_`#\-.!()[\]])/g, '$1').replace(/\s+/g, ' ').trim();
function add(r) {
  if (EXCLUDED.test(r.source.file) || /higgsfield/i.test(r.text)) return;
  const text = clean(r.text);
  if (text.length < 25) return;
  const key = text.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, '');
  const topics = [...new Set([...(r.topics || []), ...topicsOf(text)])].filter((t) => TOPICS.includes(t));
  if (!topics.length && r.kind !== 'test-run') return;
  const prev = seen.get(key);
  if (prev) { prev.alsoIn = [...(prev.alsoIn || []), r.source.file].slice(0, 6); return; }
  const rec = { id: `sd25:${r.ns}:${sha(text).slice(0, 10)}`, kind: r.kind || 'example', topics, text: text.slice(0, r.kind === 'test-run' ? 12000 : 1200),
    ...(r.conditions?.length ? { conditions: r.conditions } : {}), source: r.source, status: r.status, ...(r.evidence?.length ? { evidence: r.evidence } : {}), ...(r.notes ? { notes: String(r.notes).slice(0, 1000) } : {}) };
  seen.set(key, rec); records.push(rec);
}
const rel = (f) => path.relative(ROOT, f);
const read = (f) => fs.readFileSync(f, 'utf8');
// Sentences of a text block, kept with their line for the locator.
function segments(text) {
  const out = [];
  const lines = text.split('\n');
  let block = []; let start = 1; let inCode = false;
  const flush = (i) => { const t = block.join(' ').trim(); if (t) out.push({ text: t, line: start }); block = []; start = i + 2; };
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) { if (inCode) { flush(i); inCode = false; } else { flush(i); inCode = true; start = i + 2; } return; }
    if (inCode) { block.push(l); return; }
    if (!l.trim() || /^#{1,6}\s/.test(l) || /^\s*[-*]\s|^\s*\d+[.)]\s|^\s*\|/.test(l)) flush(i);
    if (/^#{1,6}\s/.test(l)) return;
    block.push(l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, ''));
  });
  flush(lines.length);
  // Long blocks are cut into sentence groups.
  return out.flatMap((s) => (s.text.length <= 1100 ? [s] : (s.text.match(/[^.!?]+[.!?]+(\s|$)/g) || [s.text]).reduce((acc, sent) => {
    const last = acc[acc.length - 1];
    if (last && (last.text + sent).length < 900) last.text += sent; else acc.push({ text: sent.trim(), line: s.line });
    return acc;
  }, [])));
}

// 1. Official and provider guides (never 01b, 05*, 06 notes).
const SRC = path.join(ROOT, 'seedance-2.5', 'sources');
const STATUS = { '01-': 'official', '01a-': 'official', '02a-': 'official', '02b-': 'official', '02c-': 'official', '04-': 'official', '07-': 'official', '11-': 'official', '12-': 'official', '19-': 'official', '22-': 'community', '01c-': 'community', '03a-': 'community', '03b-': 'community', '03c-': 'community', '08-': 'community', '09-': 'community', '10-': 'community' };
for (const f of fs.existsSync(SRC) ? fs.readdirSync(SRC).sort() : []) {
  const pre = Object.keys(STATUS).find((p) => f.startsWith(p));
  if (!pre || EXCLUDED.test(`sources/${f}`)) continue;
  const file = path.join(SRC, f);
  const ns = f.replace(/\.md$/, '').slice(0, 24);
  for (const s of segments(read(file))) {
    if (/^\s*(?:\{|"|curl|import |const |POST |GET |https?:)/.test(s.text) || /"model"\s*:/.test(s.text)) continue; // API bodies, code
    if (s.text.length > 1200 && !/\b(?:light|lit|shadow|frame|shot|lens|focus|camera)\b/i.test(s.text)) continue;
    add({ ns, kind: /example|prompt/i.test(s.text.slice(0, 40)) ? 'example' : 'principle', text: s.text, source: { file: rel(file), locator: `line ${s.line}`, class: STATUS[pre] === 'official' ? 'official' : 'provider' }, status: STATUS[pre] });
  }
}

// 2. Dreamina skills and canvases (sentences about light, framing, optics, place, colour only).
const RD = path.join(ROOT, 'seedance-2.5', 'raw-dreamina');
const sentences = (t) => (String(t).replace(/\n+/g, '\n').split(/(?<=[.!?])\s+|\n/).map((x) => x.trim()).filter((x) => x.length > 30 && x.length < 600));
if (fs.existsSync(RD)) {
  for (const f of fs.readdirSync(RD).filter((x) => /^dreamina-skills-.*\.json$/.test(x)).sort()) {
    const j = JSON.parse(read(path.join(RD, f)));
    for (const [name, body] of Object.entries(j)) {
      for (const s of sentences(body)) if (topicsOf(s).length) add({ ns: 'dreamina-skill', kind: 'principle', text: s, source: { file: rel(path.join(RD, f)), locator: `/${name}`, class: 'dreamina' }, status: 'community', notes: `Dreamina skill "${name}"` });
    }
  }
  const cf = path.join(RD, 'dreamina-canvas-prompts.json');
  if (fs.existsSync(cf)) {
    const j = JSON.parse(read(cf));
    for (const [board, items] of Object.entries(j)) (items || []).forEach((it, i) => {
      if (it?.t !== 'video') return;
      for (const s of sentences(it.p)) if (topicsOf(s).length) add({ ns: 'dreamina-canvas', kind: 'example', text: s, source: { file: rel(cf), locator: `/${board}/${i}`, class: 'dreamina' }, status: 'community', notes: `Dreamina canvas "${board}"` });
    });
  }
}

// 3. Our lexicon (statuses from our own tests) and the rules table (official rows only).
const LEX = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'lexicon', 'seedance.json');
if (fs.existsSync(LEX)) {
  const LMAP = { ok: 'tested-ok', weak: 'tested-weak', fail: 'tested-fail', src: 'official', server: 'tested-fail' };
  for (const e of JSON.parse(read(LEX)).entries || []) {
    if (!e.text || !LMAP[e.status]) continue;
    // Wording that came from Higgsfield's guides stays out (Denis 11.12); only our own failed tests of it are kept, as avoid/caution.
    if (/higgsfield|\bHF\b|hf-pilot/i.test(`${e.evidence || ''} ${e.text} ${e.source || ''} ${e.url || ''}`) && !['fail', 'server', 'weak'].includes(e.status)) continue;
    add({ ns: 'lexicon', kind: e.status === 'fail' || e.status === 'server' ? 'avoid' : 'phrase', text: `${e.control}: ${e.text}`, topics: topicsOf(`${e.area} ${e.control}`), source: { file: 'gateway/src/lexicon/seedance.json', locator: e.id, class: 'local-test' }, status: LMAP[e.status], notes: `Evidence: ${e.evidence || 'n/a'}` });
  }
}
const RULES = path.join(ROOT, 'seedance-2.5', 'rules.md');
if (fs.existsSync(RULES)) {
  for (const [i, l] of read(RULES).split('\n').entries()) {
    const m = /^\|\s*([A-Z]+)(\d+)\s*\|\s*([^|]*)\|\s*([^|]*)\|\s*([^|]*)\|\s*([^|]*)\|/.exec(l);
    if (!m || m[1] === 'L') continue; // L rows came through the Higgsfield mirror
    const status = ['BP', 'T', 'API', 'VT'].includes(m[1]) ? 'official' : 'community';
    add({ ns: `rules-${m[1].toLowerCase()}`, kind: 'principle', text: `${m[4].trim()} — ${m[5].trim()}`, topics: topicsOf(m[3]), source: { file: rel(RULES), locator: `line ${i + 1}, ${m[1]}${m[2]}`, class: status === 'official' ? 'official' : 'provider' }, status });
  }
}

// 4. The cinema atlas: tested rules (proven-rules) and card ideas.
const PROVEN = path.join(ROOT, 'cinema-atlas', 'proven-rules.md');
if (fs.existsSync(PROVEN)) for (const [i, l] of read(PROVEN).split('\n').entries()) {
  const m = /^(\d+)\.\s+(.+)$/.exec(l.trim());
  if (m) add({ ns: 'proven', kind: 'principle', text: m[2], source: { file: rel(PROVEN), locator: `line ${i + 1}, rule ${m[1]}`, class: 'local-test' }, status: 'tested-ok', notes: 'Our paid tests 12.xx (Russian text with the English wording quoted).' });
}
for (const f of ['light.md', 'composition.md', 'realism.md', 'anti-cliche.md']) {
  const file = path.join(ROOT, 'cinema-atlas', f);
  if (!fs.existsSync(file)) continue;
  const lines = read(file).split('\n');
  let head = '';
  lines.forEach((l, i) => {
    if (/^###\s/.test(l)) head = l.replace(/^#+\s*/, '');
    const card = /\*\*Карточка:\*\*\s*`([^`]+)`/.exec(l);
    if (card) add({ ns: `atlas-${f.replace('.md', '')}`, kind: 'example', text: card[1], source: { file: rel(file), locator: `line ${i + 1}, ${head}`, class: 'atlas' }, status: 'atlas-idea', notes: head });
  });
}

// 5. Our paid tests: every run with its full prompt (not searched as phrases), and curated phrase/avoid records.
if (RUNS && fs.existsSync(RUNS)) for (const r of JSON.parse(read(RUNS))) {
  if (!r.prompt) continue;
  add({ ns: `run-${r.cmp}`, kind: 'test-run', text: r.prompt, topics: [], source: { file: 'generations', locator: `${r.cmp}/${r.cell} ${r.id}`, class: 'local-test' }, status: 'tested-run', evidence: [{ gate: r.cmp, cell: r.cell, generationIds: [r.id] }], notes: r.from ? `Author text: ${r.from}` : '' });
}
// Wordings mined from our paid gate prompts with their verdicts (Codex x245, checked by Claude, 11-12.12): the specialist
// reuses the ok ones verbatim with only the slot words swapped, and avoids the failed ones.
// ByteDance's own wording units (Codex x250): reused when our tests have nothing — the manufacturer's phrasing, not ours.
const OFFICIAL_PHRASES = path.join(path.dirname(CURATION), 'official-phrases.json');
if (fs.existsSync(OFFICIAL_PHRASES)) for (const m of JSON.parse(read(OFFICIAL_PHRASES)).records || []) add({ ns: 'bdphrase', kind: 'phrase', status: 'official', topics: m.topics, text: m.text,
  notes: `purpose: ${m.purpose}${m.slots?.length ? `; swap only: ${m.slots.join(', ')}` : ''}${m.orig ? `; original: ${m.orig}` : ''}`, source: { file: 'scripts/seedance-kb/official-phrases.json', locator: 'bdphrase', class: 'official' } });
// Findings of the paid test batches since Gate 2a (live first in DATA_DIR/seedance-kb/test-findings.json, folded in here
// so a rebuild keeps them and gives them vectors).
const FINDINGS = path.join(path.dirname(CURATION), 'test-findings.json');
if (fs.existsSync(FINDINGS)) for (const m of JSON.parse(read(FINDINGS)).records || []) {
  const status = { ok: 'tested-ok', weak: 'tested-weak', fail: 'tested-fail' }[m.status];
  if (!status) continue;
  add({ ns: 'test', kind: m.status === 'fail' ? 'avoid' : 'phrase', status, topics: m.topics, text: m.text, conditions: m.when ? [m.when] : [], evidence: [{ gate: m.gate || null, cells: m.cells || null, verdict: m.evidence }],
    notes: `purpose: ${m.purpose}${m.slots?.length ? `; swap only: ${m.slots.join(', ')}` : ''}`, source: { file: 'scripts/seedance-kb/test-findings.json', locator: 'gate', class: 'local-test' } });
}
// The proven blur set (Denis 12.12): ready wording with [slots], taken word for word by the specialist.
const PROVEN_PHRASES = path.join(path.dirname(CURATION), 'proven-phrases.json');
if (fs.existsSync(PROVEN_PHRASES)) for (const m of JSON.parse(read(PROVEN_PHRASES)).records || []) {
  const status = { ok: 'tested-ok', weak: 'tested-weak', fail: 'tested-fail' }[m.status];
  if (!status) continue;
  add({ ns: 'proven-phrase', kind: 'phrase', status, topics: m.topics, text: m.text, conditions: m.when ? [m.when] : [], evidence: [{ verdict: m.evidence }],
    notes: `purpose: ${m.purpose}; proven blur set — write word for word; swap only the [bracketed] slots: ${m.slots.join(', ')}`, source: { file: 'scripts/seedance-kb/proven-phrases.json', locator: 'proven-phrase', class: 'local-test' } });
}
const MINED = path.join(path.dirname(CURATION), 'mined-gates.json');
if (fs.existsSync(MINED)) for (const m of JSON.parse(read(MINED)).records || []) {
  const status = { ok: 'tested-ok', weak: 'tested-weak', fail: 'tested-fail' }[m.status];
  if (!status) continue;
  add({ ns: 'gate', kind: m.status === 'fail' ? 'avoid' : 'phrase', status, topics: m.topics, text: m.text, conditions: m.when ? [m.when] : [], evidence: [{ verdict: m.evidence }],
    notes: `purpose: ${m.purpose}${m.slots?.length ? `; swap only: ${m.slots.join(', ')}` : ''}`, source: { file: 'scripts/seedance-kb/mined-gates.json', locator: 'gate', class: 'local-test' } });
}
if (fs.existsSync(CURATION)) for (const c of JSON.parse(read(CURATION)).records || []) add({ ns: c.ns || 'curated', ...c, source: c.source || { file: 'scripts/seedance-kb/curation.json', locator: c.ns || 'curated', class: 'local-test' } });

// Audit and write.
const bad = records.filter((r) => EXCLUDED.test(r.source.file) || !r.status || !r.source.locator || (/higgsfield|hf-pilot|\bHF\b/i.test(JSON.stringify(r)) && !['tested-fail', 'tested-weak'].includes(r.status)));
if (bad.length) { console.error('excluded or incomplete records', bad.slice(0, 3)); process.exit(1); }
const kb = { schemaVersion: 1, modelFamily: 'seedance-2.5', builtAt: new Date().toISOString().slice(0, 10), topics: TOPICS, counts: Object.fromEntries([...new Set(records.map((r) => r.status))].map((s) => [s, records.filter((r) => r.status === s).length])), records };
const json = JSON.stringify(kb);
if (json.length > 10 * 1024 * 1024) { console.error('kb.json over 10 MiB'); process.exit(1); }
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, json);
console.log(`${records.length} records`, kb.counts);
