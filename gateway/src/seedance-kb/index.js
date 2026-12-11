// Search of the Seedance knowledge base (Denis 11.12, Codex x237): BM25 over the records' words with a topic filter, in
// three lanes — what works (tested-ok > official > community > atlas idea), what was weak (caution) and what failed (avoid,
// with why). It only finds evidence; the Seedance specialist decides the words.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOPICS, topicsOf } from './topics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let KB = null;
let INDEX = null;
const STOP = new Set('the a an and or of to in on at for with by is are be it its this that as from into her his their she he they them than then so not no but if when which who what while all any each every one two can may must should will would very more most also only just there here up out over under about'.split(' '));
const tokens = (t) => String(t || '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(?:ing|ed|es|s)$/u, '') || w);
const WEIGHT = { 'tested-ok': 3, official: 1.6, community: 1, 'atlas-idea': 0.8, 'tested-weak': 1, 'tested-fail': 1 };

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
  const docs = units.map((r) => {
    const tf = new Map();
    for (const w of tokens(`${r.text} ${(r.conditions || []).join(' ')} ${r.notes || ''} ${r.topics.join(' ')}`)) tf.set(w, (tf.get(w) || 0) + 1);
    let len = 0; for (const v of tf.values()) len += v;
    return { r, tf, len, tt: new Set(tokens(r.text)) };
  });
  const df = new Map();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  const avg = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);
  INDEX = { docs, df, avg, n: docs.length };
  return KB;
}

function bm25(qt, d) {
  const k1 = 1.2, b = 0.75;
  let s = 0;
  for (const w of qt) {
    const f = d.tf.get(w);
    if (!f) continue;
    const idf = Math.log(1 + (INDEX.n - INDEX.df.get(w) + 0.5) / (INDEX.df.get(w) + 0.5));
    s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / INDEX.avg));
  }
  return s;
}

const CRAFT_T = new Set(tokens('light lights lamp lamps shadow shadows sun sunlight daylight window backlight backlit rim glow contrast exposure highlight highlights bokeh focus lens aperture close-up framing frame camera angle colour color warm cool pendant bounce fill key silhouette haze dawn dusk night noon morning evening cheek cheekbone face shade shaded edge'));
const STORY_RE = /[{}【】\u4e00-\u9fff]|\(\d+s|\d+-\d+s|\bShot \d|<[A-Z][\w ]*>/;
const est = (t) => Math.ceil(String(t).length / 4);
// One search: free text (the departments' own intentions and the scene facts) plus topics. Returns the lanes, each record
// trimmed to what the specialist needs, within a token budget.
export function searchSeedanceKb({ text = '', topics = [], positivePerTopic = 3, cautionPerTopic = 3, avoidPerTopic = 5, tokenBudget = 8000, exclude = [] } = {}) {
  if (!INDEX) loadKb();
  const want = topics.filter((t) => TOPICS.includes(t));
  const qt = [...new Set(tokens(text))];
  const scored = INDEX.docs.filter((d) => !exclude.includes(d.r.id) && (!want.length || d.r.topics.some((t) => want.includes(t))))
    .map((d) => ({ d, s: bm25(qt, d) * (WEIGHT[d.r.status] || 1) * (1 + 0.15 * d.r.topics.filter((t) => want.includes(t)).length), m: qt.filter((w) => d.tt.has(w)).length }))
    // Others' records must share at least three words of this shot with it, not one common word (Codex x244 #3).
    .filter((x) => x.s > 0 && (['tested-ok', 'tested-weak', 'tested-fail'].includes(x.d.r.status) || (x.m >= 3 && qt.some((w) => CRAFT_T.has(w) && x.d.tt.has(w)) && !STORY_RE.test(x.d.r.text)))).sort((a, b) => b.s - a.s);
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
    ...(r.conditions ? { when: r.conditions } : {}), ...(r.source?.locator === 'gate' && r.notes ? { use: r.notes } : {}), ...(r.evidence ? { evidence: r.evidence.map((e) => ({ gate: e.gate, cells: e.cells || e.cell, measurements: e.measurements, verdict: e.verdict })) } : {}), source: `${r.source.file} (${r.source.locator})` });
  // Our tests and the others' guidance are picked apart, so neither crowds the other out.
  const positive = [...pick(lane((s) => s === 'tested-ok'), positivePerTopic + 3), ...pick(lane((s) => ['official', 'community', 'atlas-idea'].includes(s)), positivePerTopic)].map(view);
  const caution = pick(lane((s) => s === 'tested-weak'), cautionPerTopic).map(view);
  const avoid = pick(lane((s) => s === 'tested-fail'), avoidPerTopic).map(view);
  // Within the budget: what failed and the tested first, then the rest by score.
  const out = { positive: [], caution: [], avoid: [] };
  let used = 0;
  // A share for every lane, so official and community examples are not crowded out by our own tests.
  const order = [...avoid.slice(0, 12).map((r) => ['avoid', r]), ...positive.filter((r) => r.status === 'tested-ok').slice(0, 20).map((r) => ['positive', r]), ...caution.slice(0, 4).map((r) => ['caution', r]), ...positive.filter((r) => r.status !== 'tested-ok').slice(0, 8).map((r) => ['positive', r])];
  for (const [k, r] of order) { const c = est(JSON.stringify(r)); if (used + c > tokenBudget) continue; used += c; out[k].push(r); }
  return out;
}
