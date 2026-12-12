// Search of the Seedance knowledge base (Denis 11.12, Codex x237): BM25 over the records' words with a topic filter, in
// three lanes — what works (tested-ok > official > community > atlas idea), what was weak (caution) and what failed (avoid,
// with why). It only finds evidence; the Seedance specialist decides the words.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOPICS, topicsOf } from './topics.js';
import { unpackVectors, EMB_SHA256 } from './embed.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let KB = null;
const overlayFile = () => (process.env.KB_FINDINGS === '0' ? null : process.env.KB_FINDINGS || path.join(process.env.DATA_DIR || '/data', 'seedance-kb', 'test-findings.json'));
// Same shape as scripts/seedance-kb/mined-gates.json; same mapping as the builder.
export function overlayRecords(j) {
  const S = { ok: 'tested-ok', weak: 'tested-weak', fail: 'tested-fail' };
  return (j.records || []).filter((m) => S[m.status] && String(m.text || '').trim().length >= 12).map((m) => ({ id: `sd25:test:${crypto.createHash('sha256').update(m.text).digest('hex').slice(0, 10)}`, kind: m.status === 'fail' ? 'avoid' : 'phrase', status: S[m.status], topics: (m.topics || []).filter((t) => TOPICS.includes(t)).length ? m.topics.filter((t) => TOPICS.includes(t)) : topicsOf(m.text), text: m.text, ...(m.when ? { conditions: [m.when] } : {}), evidence: [{ gate: m.gate || null, cells: m.cells || null, verdict: m.evidence || null }], notes: `purpose: ${m.purpose || ''}${m.slots?.length ? `; swap only: ${m.slots.join(', ')}` : ''}`, source: { file: 'data/seedance-kb/test-findings.json', locator: 'gate', class: 'local-test' } })).filter((r) => r.topics.length);
}
let INDEX = null;
const STOP = new Set('the a an and or of to in on at for with by is are be it its this that as from into her his their she he they them than then so not no but if when which who what while all any each every one two can may must should will would very more most also only just there here up out over under about'.split(' '));
const tokens = (t) => String(t || '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(?:ing|ed|es|s)$/u, '') || w);
const WEIGHT = { 'tested-ok': 3, official: 1.6, community: 1, 'atlas-idea': 0.8, 'tested-weak': 1, 'tested-fail': 1 };

function makeDoc(r) {
  const tf = new Map();
  for (const w of tokens(`${r.text} ${(r.conditions || []).join(' ')} ${r.notes || ''} ${r.topics.join(' ')}`)) tf.set(w, (tf.get(w) || 0) + 1);
  let len = 0; for (const v of tf.values()) len += v;
  return { r, tf, len, tt: new Set(tokens(r.text)) };
}
// The text a unit is embedded by (the builder and the stale check use the same function).
export const embedInput = (r) => `${r.text} ${(r.conditions || []).join(' ')} ${/purpose:/.test(r.notes || '') ? r.notes : ''}`.slice(0, 900);
export const embedInputsHash = (units) => crypto.createHash('sha256').update(units.map((r) => `${r.id}\u0000${embedInput(r)}`).join('\u0001')).digest('hex');

// Live findings (Denis 12.12; Codex x251): a small index of their own beside the base one, rebuilt only when the file
// changes; a broken or missing file means no live findings, never a failed search.
let OV = { mtime: -1, docs: [] };
function overlayDocs() {
  const f = overlayFile();
  let st = null; try { st = f ? fs.statSync(f) : null; } catch { st = null; }
  const m = st ? st.mtimeMs : 0;
  if (m === OV.mtime) return OV.docs;
  let docs = [];
  if (st) { try { const have = new Set(KB.records.map((r) => r.id)); docs = overlayRecords(JSON.parse(fs.readFileSync(f, 'utf8'))).filter((r) => !have.has(r.id)).map(makeDoc); } catch { docs = []; } }
  OV = { mtime: m, docs };
  return docs;
}

export function loadKb(file = path.join(HERE, 'kb.json')) {
  if (KB && !file) return KB;
  KB = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Others' long prompts are indexed by their craft sentences (dry-run audit 11.12): a whole story prompt matched a light
  // query by its dialogue ("pinches her cheeks") and showed none of its craft.
  const CRAFT = /\b(?:light\w*|lit|lamp\w*|shadow\w*|sun\w*|daylight|backlight\w*|rim|silhouette\w*|glow\w*|contrast|expos\w*|highlight\w*|key|fill|bounce\w*|bokeh|focus\w*|depth of field|lens|aperture|shot|close-up|framing|frame\w*|camera|angle|eye level|composition|colou?r\w*|grade|tone\w*|haze|fog|mist|atmosphere|warm|cool|cinematic|film)\b/i;
  // Story parts of others' prompts (dialogue, timecodes, shot lists, named characters, reference tags) carry no craft
  // for another shot (Codex x244 #3).
  const STORY = /[{}【】\u4e00-\u9fff]|\b\d+(?:\.\d+)?\s?s\b|\(\d+s|\d+-\d+s|\bShot \d|<[A-Z][\w ]*>|@(?:Image|Video|Audio) ?\d|\[(?:Image|Video) ?\d/;
  const units = KB.records.filter((r) => r.kind !== 'test-run').flatMap((r) => {
    if (['tested-ok', 'tested-weak', 'tested-fail'].includes(r.status) || r.text.length <= 320) return [r];
    const sn = r.text.split(/(?<=[.!?。])\s*/).filter((x) => x.trim().length > 20);
    const out = [];
    for (let i = 0; i < sn.length; i += 1) { const t = sn[i] + (sn[i + 1] && sn[i].length + sn[i + 1].length < 300 ? ` ${sn[i + 1]}` : ''); if (!CRAFT.test(t) || STORY.test(t)) continue; const topics = topicsOf(t).filter((k) => r.topics.includes(k) || TOPICS.includes(k)); if (!topics.length) continue; out.push({ ...r, id: `${r.id}#${i + 1}`, text: t, topics }); }
    return out;
  });
  const docs = units.map(makeDoc);
  const df = new Map();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  const avg = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);
  INDEX = { docs, df, avg, n: docs.length, emb: null };
  // Meaning vectors of the same units, built by scripts/embed-seedance-kb.mjs; absent or stale → keyword search only.
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'kb-emb.json'), 'utf8'));
    const vec = unpackVectors(fs.readFileSync(path.join(path.dirname(file), 'kb-emb.bin')), meta.dims);
    const at = new Map(meta.ids.map((id, i) => [id, i]));
    // Only vectors built from exactly these units and inputs with the pinned model (Codex x251); otherwise none.
    if (vec.n === meta.ids.length && meta.inputsHash === embedInputsHash(units) && meta.modelSha === EMB_SHA256.model) { INDEX.emb = { vec, model: meta.model }; for (const d of docs) d.ei = at.get(d.r.id); }
  } catch { /* keyword search only */ }
  return KB;
}

export function kbUnits() { if (!INDEX) loadKb(); return INDEX.docs.map((d) => d.r); }
export function kbHasVectors() { if (!INDEX) loadKb(); return !!INDEX.emb; }

function bm25(qt, d) {
  const k1 = 1.2, b = 0.75;
  let s = 0;
  for (const w of qt) {
    const f = d.tf.get(w);
    if (!f) continue;
    const dfw = INDEX.df.get(w) ?? 0; const idf = Math.log(1 + (INDEX.n - dfw + 0.5) / (dfw + 0.5)); // a word only live findings have: df 0 (Codex x252)
    s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / INDEX.avg));
  }
  return s;
}

const CRAFT_T = new Set(tokens('light lights lamp lamps shadow shadows sun sunlight daylight window backlight backlit rim glow contrast exposure highlight highlights bokeh focus lens aperture close-up framing frame camera angle colour color warm cool pendant bounce fill key silhouette haze dawn dusk night noon morning evening cheek cheekbone face shade shaded edge'));
const STORY_RE = /[{}【】\u4e00-\u9fff]|\(\d+s|\d+-\d+s|\bShot \d|<[A-Z][\w ]*>/;
const est = (t) => Math.ceil(String(t).length / 4);
// One search: free text (the departments' own intentions and the scene facts) plus topics. Returns the lanes, each record
// trimmed to what the specialist needs, within a token budget.
export function searchSeedanceKb({ text = '', qvec = null, topics = [], positivePerTopic = 3, cautionPerTopic = 3, avoidPerTopic = 5, tokenBudget = 8000, exclude = [], pin = [] } = {}) {
  if (!INDEX) loadKb();
  const want = topics.filter((t) => TOPICS.includes(t));
  const qt = [...new Set(tokens(text))];
  const pool = [...INDEX.docs, ...overlayDocs()].filter((d) => !exclude.includes(d.r.id) && (!want.length || d.r.topics.some((t) => want.includes(t))));
  // Words and meaning together (Denis 12.12): a record saying the same thing in other words is found by its meaning.
  const qv = (Array.isArray(qvec) ? qvec : qvec ? [qvec] : []).filter(Boolean);
  const useVec = qv.length && INDEX.emb;
  const raw = pool.map((d) => ({ d, b: bm25(qt, d), c: useVec && d.ei != null ? Math.max(...qv.map((v) => INDEX.emb.vec.cos(v, d.ei))) : 0, m: qt.filter((w) => d.tt.has(w)).length }));
  const maxB = Math.max(1e-9, ...raw.map((x) => (Number.isFinite(x.b) ? x.b : 0)));
  const scored = raw.map((x) => ({ ...x, s: (useVec ? 0.5 * x.b / maxB + 0.5 * Math.max(0, x.c - 0.2) / 0.6 : x.b) * (WEIGHT[x.d.r.status] || 1) * (x.d.r.kind === 'phrase' && x.d.r.status === 'official' ? 1.4 : 1) * (1 + 0.15 * x.d.r.topics.filter((t) => want.includes(t)).length) }))
    // Others' records must share at least three words of this shot with it, not one common word (Codex x244 #3) — or mean
    // nearly the same (cosine ≥ 0.55) and still be about the craft.
    .filter((x) => x.s > 0 && (['tested-ok', 'tested-weak', 'tested-fail'].includes(x.d.r.status) || (x.d.r.kind === 'phrase' && x.d.r.status === 'official' && (x.m >= 1 || x.c >= 0.45)) || (!STORY_RE.test(x.d.r.text) && ((x.m >= 3 && qt.some((w) => CRAFT_T.has(w) && x.d.tt.has(w))) || (useVec && x.c >= 0.55 && [...x.d.tt].some((w) => CRAFT_T.has(w))))))).sort((a, b) => b.s - a.s);
  // Only records near the best of their lane: a long query shares common words (face, light, shoulder) with many
  // unrelated official prompts (dry-run audit 11.12).
  // Our own findings (tested) are few and all count: every one on these topics is kept, best first (Denis 11.12: "why do
  // you forget our findings"); others' records only near the best of their lane.
  const OURS = new Set(['tested-ok', 'tested-weak', 'tested-fail']);
  const lane = (st) => { const l = scored.filter((x) => st(x.d.r.status)); const top = l[0]?.s || 0; return l.filter((x) => OURS.has(x.d.r.status) || x.s >= 0.45 * top); };
  const pick = (list, per) => {
    const out = []; const used = new Map();
    const parents = new Set();
    for (const x of list) {
      const parent = x.d.r.id.split('#')[0]; if (parents.has(parent)) continue;
      const t = x.d.r.topics.find((k) => want.includes(k)) || x.d.r.topics[0];
      if ((used.get(t) || 0) >= per) continue;
      used.set(t, (used.get(t) || 0) + 1); out.push(x.d.r); parents.add(parent);
      if (out.length >= per * Math.max(1, want.length)) break;
    }
    return out;
  };
  // A long record is shown by its most relevant sentences, not its first 450 characters (a whole official prompt is
  // mostly dialogue and story; the craft is in one or two of its sentences).
  const qset = new Set(qt);
  const snippet = (t) => {
    if (t.length <= 320) return t;
    const sn = t.split(/(?<=[.!?。])\s*/).filter((x) => x.trim());
    const sc = sn.map((x) => tokens(x).filter((w) => qset.has(w)).length + 2 * topicsOf(x).filter((k) => want.includes(k)).length);
    let best = 0; for (let i = 1; i < sn.length; i++) if (sc[i] > sc[best]) best = i;
    let out = sn[best]; if (best + 1 < sn.length && out.length + sn[best + 1].length < 380 && sc[best + 1] > 0) out += ` ${sn[best + 1]}`;
    return `${best > 0 ? '… ' : ''}${out.slice(0, 450)}${best + 1 < sn.length ? ' …' : ''}`;
  };
  // Our notes in brackets ("(hidden ceiling lamp)") are context, not wording: the writer copied them into a prompt.
  const wording = (t) => String(t).replace(/\s*\([^()]{3,}\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const notesOf = (t) => (String(t).match(/\(([^()]{3,})\)/g) || []).map((x) => x.slice(1, -1)).join('; ');
  const view = (r) => ({ id: r.id, status: r.status, topics: r.topics.filter((t) => !want.length || want.includes(t)).slice(0, 4), text: ['tested-ok', 'tested-weak', 'tested-fail'].includes(r.status) ? wording(r.text).slice(0, 450) : snippet(r.text), ...(['tested-ok', 'tested-weak', 'tested-fail'].includes(r.status) && notesOf(r.text) ? { context: notesOf(r.text) } : {}),
    ...(r.conditions ? { when: r.conditions } : {}), ...(['gate', 'bdphrase', 'proven-phrase'].includes(r.source?.locator) && r.notes ? { use: r.notes } : {}), ...(r.evidence ? { evidence: r.evidence.map((e) => ({ gate: e.gate, cells: e.cells || e.cell, measurements: e.measurements, verdict: e.verdict })) } : {}), source: `${r.source.file} (${r.source.locator})` });
  // Our tests and the others' guidance are picked apart, so neither crowds the other out.
  const positive = [...pick(lane((s) => s === 'tested-ok'), positivePerTopic + 3), ...pick(lane((s) => ['official', 'community', 'atlas-idea'].includes(s)), positivePerTopic)].map(view);
  const caution = pick(lane((s) => s === 'tested-weak'), cautionPerTopic).map(view);
  const avoid = pick(lane((s) => s === 'tested-fail'), avoidPerTopic).map(view);
  // Within the budget: what failed and the tested first, then the rest by score.
  const out = { positive: [], caution: [], avoid: [] };
  let used = 0;
  // Records the shot's facts call for (the proven blur set, Codex x257): always given first, whatever the search scored —
  // the code chooses which records the specialist reads, never the prompt's words.
  const pinned = pin.map((id) => INDEX.docs.find((d) => d.r.id === id)?.r).filter((r) => r && r.status === 'tested-ok').map(view);
  for (const r of pinned) { used += est(JSON.stringify(r)); out.positive.push(r); }
  const pinnedIds = new Set(pinned.map((r) => r.id));
  // A share for every lane, so official and community examples are not crowded out by our own tests.
  const order = [...avoid.slice(0, 12).map((r) => ['avoid', r]), ...positive.filter((r) => r.status === 'tested-ok').slice(0, 20).map((r) => ['positive', r]), ...caution.slice(0, 4).map((r) => ['caution', r]), ...positive.filter((r) => r.status !== 'tested-ok').slice(0, 8).map((r) => ['positive', r])];
  for (const [k, r] of order) { if (pinnedIds.has(r.id)) continue; const c = est(JSON.stringify(r)); if (used + c > tokenBudget) continue; used += c; out[k].push(r); }
  return out;
}
