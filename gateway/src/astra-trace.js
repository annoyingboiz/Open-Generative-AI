// Astra trace (astra-trace/1): for every Auto-direct run — resolved or failed — which pass produced what, from which
// inputs, and for each sentence of the final prompt who owns it, who wrote it and what it was made from. Kept always
// (not only in debug) and linked to every clip made from it (Denis 9.12; Codex x152 increment 1).
//
// Increment 1 observes only: it never changes a prompt (no instruction to any model changes). Reasons are the fields
// the passes already return (audits, style-parameter authority, contribution roles); a required short "because" per
// decision comes with the light book (increment 2).
import { sha256 } from './astra-contract.js';

export const TRACE_SCHEMA = 'astra-trace/1';
const MAX_JSON = 4_000_000;

const clip = (s, n = 400) => String(s ?? '').slice(0, n);
const words = (s) => String(s ?? '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}@]+/u).filter((w) => w.length > 1);

export function createTrace({ requestId, userText = '', direction = null, model = null, look = null, panelLook = null, context = null }) {
  return {
    schema: TRACE_SCHEMA,
    runId: requestId,
    requestId,
    createdAt: Date.now(),
    status: 'running',
    input: { userText: clip(userText, 8000), direction, model, look, panelLook, context },
    passes: [],
    departments: null,
    failure: null,
    prompt: null,
    sentences: [],
    coverage: null,
  };
}

// One pass: its input summary (ids, not secrets), its normalized output and its status.
export function addPass(trace, pass, { status = 'ok', model = null, ms = null, inputs = [], output = null, reasons = [], note = null } = {}) {
  if (!trace) return;
  trace.passes.push({ pass, status, model, ms, inputs, reasons, note, output });
  trace.checkpoint?.(); // saved after every pass (not enumerable: never part of the trace itself)
}

// Nothing secret is stored (Codex x155): a web address keeps no query (signed links), data: pictures, bearer tokens,
// API keys and "key=…"-style values are blanked — in the author's text, model errors and every pass output alike.
// Hashes (64 hex) stay.
export function redact(value) {
  if (typeof value === 'string') {
    return value
      .replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, '[picture data]')
      .replace(/\b(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>]*/gi, '$1?[query removed]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [removed]')
      .replace(/\b(?:sk|pk|rk|xox[abp])-[A-Za-z0-9_-]{12,}/g, '[key removed]')
      .replace(/\b(api[_-]?key|access[_-]?token|token|secret|password|passwd|authorization)(\s*[:=]\s*)["']?[^\s"',;]{6,}/gi, '$1$2[removed]');
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') { const o = {}; for (const [k, v] of Object.entries(value)) o[k] = redact(v); return o; }
  return value;
}

// Every leaf string of the writer view, with its path — what the writer was given to say.
function leaves(view, base = 'writerView', out = []) {
  if (typeof view === 'string') { if (view.trim().length > 3) out.push({ path: base, text: view }); return out; }
  if (Array.isArray(view)) { view.forEach((v, i) => leaves(v, `${base}[${i}]`, out)); return out; }
  if (view && typeof view === 'object') for (const [k, v] of Object.entries(view)) leaves(v, `${base}.${k}`, out);
  return out;
}

// Who owns a writer-view field (the fact or intent), by its path. The writer only renders it.
export function ownerOfPath(path, ctx = {}) {
  const p = String(path);
  if (/^writerView\.linkedLight\./.test(p)) return { owner: 'B', rule: 'director light placement (lightPlacements), written as one linked sentence' };
  // Codex x231: the guard is a computed source fact; background/grade come only from the library entry B selected.
  if (/^writerView\.lightPlan\.guard$/.test(p)) return { owner: 'code:source-guard', rule: 'the sources that glow in this shot and where they are (B per-shot states)' };
  if (/^writerView\.lightPlan\./.test(p)) return { owner: ctx.lightScheme && ctx.lightScheme !== 'sources' ? `library:${ctx.lightScheme}` : 'code:light-scheme', rule: `wording library entry${ctx.lightScheme ? ` (${ctx.lightScheme})` : ''}, selected by the director` };
  if (/^writerView\.placeSignature$/.test(p)) return { owner: 'B', rule: 'director place signature (large parts of the place picture), composed by code' };
  if (/^writerView\.modellingResult$/.test(p)) return { owner: 'C1', rule: 'light department modelling sentence' };
  if (/^writerView\.focus\./.test(p)) return { owner: 'code:focus-resolver', rule: 'shot-map focus sentence (optics + layers)' };
  if (/^writerView\.frame(\.|$)/.test(p)) return { owner: 'code:framing', rule: 'framing from the shot size (the panel look or the author’s framing words) and the director’s camera' };
  if (/^writerView\.place\./.test(p)) return { owner: 'P1', rule: 'scene portrait (place, time, weather)' };
  if (/^writerView\.visibleEmitters\[/.test(p)) return { owner: 'P1', rule: 'scene portrait (visible light sources)' };
  if (/^writerView\.style\.facts\[/.test(p)) return { owner: 'author', rule: 'the author’s style words (B fact)' };
  if (/^writerView\.(sound|keep)\[/.test(p)) return { owner: 'author', rule: 'the author’s words (B fact)' };
  if (/^writerView\.references\[/.test(p)) return { owner: 'code:place-line', rule: 'reference role line (place)' };
  if (/^writerView\.layers\[/.test(p)) return { owner: 'D:resolver', rule: 'layers from the director’s entities and the shot geometry' };
  if (/^writerView\.lightingResults\[/.test(p)) return { owner: 'C1', rule: 'light department contribution' };
  if (/^writerView\.style\.parameters\./.test(p)) return { owner: 'B', rule: 'director style parameter' };
  if (/^writerView\.style\./.test(p)) return { owner: 'B', rule: 'director style' };
  if (/^writerView\.colour(\.|$)/.test(p)) return { owner: 'C4', rule: 'colourist' };
  if (/^writerView\.atmosphere/.test(p)) return { owner: 'C3', rule: 'atmosphere department' };
  if (/^writerView\.(subject|action|sceneFacts|authorLight|authorFraming|dialogue)/.test(p)) return { owner: 'author', rule: 'the author’s words (B fact)' };
  if (/^writerView\.intent\./.test(p)) return { owner: 'B', rule: 'director intent' };
  return { owner: 'D:resolver', rule: 'writer view' };
}

// Sentences of the final prompt with exact spans (block labels such as "Style:" stay with their sentence).
export function splitSentences(prompt) {
  const text = String(prompt ?? '');
  const out = [];
  const re = /[^.!?\n]+(?:[.!?]+["”’)]*|(?=\n)|$)/gu;
  let m;
  while ((m = re.exec(text))) {
    const raw = m[0];
    if (!raw.trim()) { if (re.lastIndex === m.index) re.lastIndex += 1; continue; }
    const lead = raw.length - raw.trimStart().length;
    const start = m.index + lead;
    const body = raw.trim();
    const block = /^([A-Z][A-Za-z ]{1,20}):\s/.exec(body)?.[1] || null;
    out.push({ start, end: start + body.length, text: body, block });
  }
  return out;
}

const jaccard = (a, b) => { const A = new Set(words(a)); const B = new Set(words(b)); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n += 1; return n / (A.size + B.size - n); };
const containment = (small, big) => { const A = words(small); if (!A.length) return 0; const B = new Set(words(big)); return A.filter((w) => B.has(w)).length / A.length; };

// For each sentence: the writer-view fields it renders (exact copy, close rendering, or loose), their owners and
// their inputs. A sentence with no matching field is the writer's own words.
export function attribute(prompt, { writerView = {}, retained = [], contributions = [], facts = [], styleParameters = {}, lightScheme = null } = {}) {
  const fields = leaves(writerView).filter((l) => !/\.(?:id|entityId|tag|role|where|direction|hardness|colour)$/.test(l.path) || /lightPlan|focus|frame/.test(l.path));
  // Composite fields: a writer renders a light result, a layer or the colour as one sentence from several parts.
  const join = (...xs) => xs.flat().filter((x) => typeof x === 'string' && x.trim()).join(' ');
  (writerView.lightingResults || []).forEach((l, i) => fields.push({ path: `writerView.lightingResults[${i}]`, text: join(l.hardness, l.colour, l.direction, l.results || []) }));
  (writerView.layers || []).forEach((l, i) => fields.push({ path: `writerView.layers[${i}]`, text: join(l.names || [], l.where, l.region, l.looks, l.visiblePart, l.share) }));
  // The colourist's own words only (Codex x155): the director's colour parameter is its own field, owned by B.
  if (writerView.colour) {
    fields.push({ path: 'writerView.colour', text: join(writerView.colour.palette || [], writerView.colour.contrast, writerView.colour.skin) });
    if ((writerView.colour.palette || []).length) fields.push({ path: 'writerView.colour.palette', text: join(writerView.colour.palette) });
  }
  const sp = writerView.style?.parameters || {};
  for (const k of Object.keys(sp)) if (typeof sp[k] === 'string' && sp[k].trim()) fields.push({ path: `writerView.style.parameters.${k}`, text: sp[k] });
  // No atmosphere chosen: the writer says the air is clear — the atmosphere department's decision.
  if (!writerView.atmosphere) ['no haze', 'clear air', 'no smoke', 'no fog'].forEach((t) => fields.push({ path: 'writerView.atmosphere(none)', text: t }));
  if (writerView.frame) fields.push({ path: 'writerView.frame', text: join(writerView.frame.framedSubject, writerView.frame.region, writerView.frame.height, writerView.frame.angle, writerView.frame.behavior) });
  { const seen = new Set(); for (let i = fields.length - 1; i >= 0; i -= 1) { const k = `${fields[i].path}\u0000${fields[i].text}`; if (seen.has(k)) fields.splice(i, 1); else seen.add(k); } }
  const sents = splitSentences(prompt);
  const byContribution = (path) => {
    const i = Number((/lightingResults\[(\d+)\]/.exec(path) || [])[1]);
    if (!Number.isInteger(i)) return null;
    const r = retained[i]; if (!r) return null;
    const c = contributions.find((x) => x.id === r.id) || null;
    return { contributionId: r.id, kind: r.kind, emitterId: r.emitterId, motivationEmitterId: r.motivationEmitterId, role: c?.role || null, hardness: c?.hardness || null, relativeStrength: c?.relativeStrength ?? null, colour: c?.colour || null };
  };
  const out = sents.map((s, idx) => {
    const body = s.block ? s.text.slice(s.block.length + 1).trim() : s.text;
    const scored = fields.map((f) => {
      const ft = f.text.trim().replace(/[.;:]+$/, '');
      const bt = body.replace(/[.;:]+$/, '');
      // Exact: the sentence is that field (or that field is mostly this sentence) — a short name inside a long
      // sentence is not a match.
      const exact = bt === ft || (ft.includes(bt) && bt.length >= 12) || (bt.includes(ft) && ft.length >= 0.6 * bt.length);
      // How much of the field the sentence says, and how much of the sentence the field explains (long sentences only).
      // A short field said whole inside a longer sentence that mixes several owners ("brown and cream, …, no haze").
      const fw = words(f.text);
      const whole = fw.length >= 2 && containment(f.text, body) >= 0.8 ? 0.4 : 0;
      const raw = exact ? 1 : Math.max(whole, jaccard(body, f.text), 0.9 * containment(f.text, body) * Math.min(1, f.text.length / Math.max(1, body.length) * 1.5), words(body).length >= 5 ? 0.75 * containment(body, f.text) : 0);
      // A sentence that says "no"/"not" where the field does not (or the other way), or other numbers, is a weaker
      // match: words alone would tie "the lamp is on" to "the lamp is off" (Codex x155).
      // Only when the denied word is one the other side says plainly (a sentence may deny something else: "no haze").
      const negW = (t) => { const w = words(t); const o = new Set(); w.forEach((x, i) => { if (/^(no|not|never|without|nor)$/.test(x)) w.slice(i + 1, i + 4).forEach((y) => o.add(y)); }); return o; };
      const flips = (a, b) => { const na = negW(a); const B = new Set(words(b)); const nb = negW(b); return [...na].some((w) => w.length > 2 && B.has(w) && !nb.has(w)); };
      const onOff = (a, b) => { const A = new Set(words(a)); const B = new Set(words(b)); return (A.has('off') && B.has('on') && !B.has('off')) || (A.has('on') && B.has('off') && !A.has('off')); };
      const nums = (t) => (String(t).match(/\d+(?:\.\d+)?/g) || []).sort().join(',');
      const contradicts = flips(body, f.text) || flips(f.text, body) || onOff(body, f.text);
      const score = exact ? 1 : raw * (contradicts ? 0.5 : 1) * (nums(body) && nums(f.text) && nums(body) !== nums(f.text) ? 0.7 : 1);
      return { ...f, score, exact, len: ft.length };
    }).filter((f) => f.score >= 0.34).sort((a, b) => b.score - a.score || b.len - a.len).slice(0, 4);
    const top = scored[0] || null;
    const method = !top ? 'writer-own' : top.exact ? 'exact' : top.score >= 0.6 ? 'close' : 'loose';
    const sources = scored.map((f) => {
      const own = ownerOfPath(f.path, { lightScheme });
      const extra = own.owner === 'C1' ? byContribution(f.path) : own.owner === 'B' && /style\.parameters\.(\w+)/.test(f.path) ? (() => { const k = /style\.parameters\.(\w+)/.exec(f.path)[1]; const sp = styleParameters?.[k]; return sp ? { parameter: k, authority: sp.authority || null, sourceStyle: sp.sourceStyle || null } : null; })() : null;
      return { path: f.path, score: Math.round(f.score * 100) / 100, owner: own.owner, rule: own.rule, ...(extra ? { detail: extra } : {}) };
    });
    const authorFacts = facts.filter((f) => (f.spans || []).length && f.original && body.toLowerCase().includes(String(f.original).toLowerCase().slice(0, 60))).map((f) => f.id);
    // A loose match is a candidate, not an owner (Codex x155): the page says so.
    return { id: `sentence:${idx + 1}`, block: s.block, span: { start: s.start, end: s.end }, text: s.text, textHash: sha256(s.text), method, authoritative: method === 'exact' || method === 'close', renderedBy: method === 'exact' && sources[0] && /^code:/.test(sources[0].owner) ? sources[0].owner : 'E:writer', owners: [...new Set(sources.map((x) => x.owner))], sources, ...(authorFacts.length ? { authorFactIds: authorFacts } : {}) };
  });
  const covered = out.filter((s) => s.method !== 'writer-own').length;
  const firm = out.filter((s) => s.authoritative).length;
  // Increment 1 is attribution by matching (telemetry), not the writer's own sentence→claim map — that comes with the
  // light book (Codex x155 finding 6).
  return { sentences: out, coverage: { method: 'matching', sentences: out.length, linked: covered, firm, candidates: covered - firm, writerOwn: out.length - covered } };
}

export function finishTrace(trace, { status, departments, failure = null, prompt = null, attribution = null }) {
  if (!trace) return trace;
  trace.status = status;
  trace.departments = departments || null;
  trace.failure = failure;
  if (prompt != null) trace.prompt = { reviewed: String(prompt), reviewedHash: sha256(String(prompt)) };
  if (attribution) { trace.sentences = attribution.sentences; trace.coverage = attribution.coverage; }
  trace.finishedAt = Date.now();
  return trace;
}

// Sentences the engine added at send time (look phrases, frame hold) — present in the provider prompt, absent from the
// reviewed prompt.
export function sendTimeAdditions(reviewed, provider) {
  const have = new Set(splitSentences(reviewed).map((s) => s.text));
  return splitSentences(provider).filter((s) => !have.has(s.text)).map((s) => ({ text: s.text, owner: 'code:look-at-send', span: { start: s.start, end: s.end } }));
}

// What changed between the reviewed prompt and the prompt the studio sent (Codex x155): the studio turns @tags into
// the model's own words, so a sentence counts as kept when the words it says (without its tags) are all in one sent
// sentence. Kept, edited or removed reviewed sentences, and sent sentences that are not in the reviewed prompt.
export function promptEdits(reviewed, sent) {
  const bare = (t) => words(t).filter((w) => !w.startsWith('@'));
  const R = splitSentences(reviewed).map((s) => ({ text: s.text, w: bare(s.text) }));
  const S = splitSentences(sent).map((s) => ({ text: s.text, w: new Set(words(s.text)) }));
  const has = (r, s) => r.w.length > 0 && r.w.filter((x) => s.w.has(x)).length / r.w.length;
  const removed = [];
  const used = new Set();
  for (const r of R) {
    const best = S.map((s, i) => ({ i, c: has(r, s) })).sort((a, b) => b.c - a.c)[0];
    if (best && best.c === 1) used.add(best.i);
    else { if (best && best.c >= 0.6) used.add(best.i); removed.push({ text: r.text, kept: best ? Math.round(best.c * 100) / 100 : 0 }); }
  }
  const added = S.filter((s, i) => !used.has(i) && !R.some((r) => has(r, s) >= 0.6)).map((s) => s.text);
  return { edited: removed.length > 0 || added.length > 0, removed, added };
}

// Storage (SQLite, migration 22). The trace is the owner's: read only by the user who made it.
export function createTraceStore(db) {
  const q = {
    save: db.prepare(`INSERT INTO astra_traces (id, user_id, status, created_at, updated_at, reviewed_sha256, json) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, reviewed_sha256 = excluded.reviewed_sha256, json = excluded.json`),
    get: db.prepare('SELECT * FROM astra_traces WHERE id = ? AND user_id = ?'),
    link: db.prepare('INSERT INTO astra_trace_links (trace_id, generation_id, created_at, provider_sha256, send_added_json, edits_json) VALUES (?, ?, ?, ?, ?, ?)'),
    links: db.prepare('SELECT generation_id, created_at, provider_sha256, send_added_json, edits_json FROM astra_trace_links WHERE trace_id = ? ORDER BY created_at'),
    ofGeneration: db.prepare('SELECT trace_id FROM astra_trace_links WHERE generation_id = ?'),
  };
  return {
    save(userId, trace) {
      const safe = redact(trace);
      // Bytes, not characters; when too large, the largest pass outputs go first, one by one, so the rest is kept
      // (Codex x155).
      let json = JSON.stringify(safe);
      if (Buffer.byteLength(json) > MAX_JSON) {
        const order = safe.passes.map((p, i) => ({ i, n: Buffer.byteLength(JSON.stringify(p.output ?? null)) })).sort((a, b) => b.n - a.n);
        for (const { i } of order) {
          safe.passes[i] = { ...safe.passes[i], output: '(too large; dropped)' };
          safe.truncated = true;
          json = JSON.stringify(safe);
          if (Buffer.byteLength(json) <= MAX_JSON) break;
        }
        if (Buffer.byteLength(json) > MAX_JSON) json = JSON.stringify({ schema: safe.schema, runId: safe.runId, requestId: safe.requestId, createdAt: safe.createdAt, status: safe.status, prompt: safe.prompt, departments: safe.departments, failure: safe.failure, truncated: true, passes: [], sentences: [] });
      }
      q.save.run(trace.runId, userId, trace.status, trace.createdAt, Date.now(), trace.prompt?.reviewedHash || null, json);
    },
    get(userId, id) {
      const row = q.get.get(String(id), userId);
      if (!row) return null;
      const trace = JSON.parse(row.json);
      trace.links = q.links.all(row.id).map((l) => ({ generationId: l.generation_id, at: l.created_at, providerHash: l.provider_sha256, sendAdded: JSON.parse(l.send_added_json || '[]'), edits: l.edits_json ? JSON.parse(l.edits_json) : null }));
      return trace;
    },
    exists(userId, id) { return Boolean(q.get.get(String(id), userId)); },
    // The trace's state for a clip about to be made: only the owner's resolved trace can back a directed clip.
    status(userId, id) { return q.get.get(String(id), userId)?.status || null; },
    // sent: the prompt the studio sent (its @tags already in the model's words); provider: what goes to the provider.
    // Throws on a storage error — the caller then sends nothing (Codex x155: no paid clip without its link).
    link(userId, id, generationId, sent, provider) {
      const row = q.get.get(String(id), userId);
      if (!row) return false;
      const reviewed = JSON.parse(row.json)?.prompt?.reviewed ?? '';
      q.link.run(String(id), String(generationId), Date.now(), sha256(String(provider ?? '')), JSON.stringify(sendTimeAdditions(sent, provider)), JSON.stringify(promptEdits(reviewed, sent)));
      return true;
    },
    ofGeneration(generationId) { return q.ofGeneration.get(String(generationId))?.trace_id || null; },
  };
}

// Stage B: every part of the writer view gets a short id the writer can cite (its decision), with its owner. The writer
// returns, for each sentence it writes, the ids it renders — an authoritative map instead of word matching.
export function claimRegistry(writerView = {}) {
  const reg = {};
  const put = (id, path, text) => { if (text == null || (typeof text === 'string' && !text.trim())) return; reg[id] = { path, text: typeof text === 'string' ? text : JSON.stringify(text), ...ownerOfPath(path) }; };
  // A light by itself (its direction, edge and colour) and each of its results on its own (Codex x161: atomic ids).
  (writerView.lightingResults || []).forEach((l, i) => { put(`L${i + 1}`, `writerView.lightingResults[${i}]`, l); (l.results || []).forEach((r, j) => put(`L${i + 1}-${j + 1}`, `writerView.lightingResults[${i}]`, r)); });
  if (writerView.exposure) put('EXPO', 'writerView.lightingResults[exposure]', writerView.exposure);
  if (writerView.place) put('PLACE', 'writerView.place.type', writerView.place);
  (writerView.surfaces || []).forEach((t, i) => put(`SURF${i + 1}`, `writerView.surfaces[${i}]`, t));
  if (writerView.style?.colourRelationship) put('S-colourRelationship', 'writerView.style.colourRelationship', writerView.style.colourRelationship);
  (writerView.style?.facts || []).forEach((t, i) => put(`T-style-${i + 1}`, `writerView.style.facts[${i}]`, t));
  for (const k of ['sound', 'keep']) (writerView[k] || []).forEach((t, i) => put(`T-${k}-${i + 1}`, `writerView.${k}[${i}]`, t));
  if (writerView.intent?.notice) put('NOTICE', 'writerView.intent.notice', writerView.intent.notice);
  const lp = writerView.lightPlan || {};
  if (lp.background) put('P1', 'writerView.lightPlan.background', lp.background);
  (writerView.linkedLight?.sentences || []).forEach((t, i) => put(`P${4 + i}`, `writerView.linkedLight.sentences[${i}]`, t));
  if (lp.guard) put('P2', 'writerView.lightPlan.guard', lp.guard);
  if (lp.grade) put('P3', 'writerView.lightPlan.grade', lp.grade);
  if (writerView.modellingResult) put('MOD', 'writerView.modellingResult', writerView.modellingResult);
  if (writerView.placeSignature) put('SIG', 'writerView.placeSignature', writerView.placeSignature);
  if (writerView.focus?.sentence) put('FOCUS', 'writerView.focus.sentence', writerView.focus.sentence);
  if (writerView.colour) put('COL', 'writerView.colour', writerView.colour);
  if (writerView.atmosphere) put('AIR', 'writerView.atmosphere', writerView.atmosphere);
  (writerView.authorLight || []).forEach((t, i) => put(`U${i + 1}`, `writerView.authorLight[${i}]`, t));
  (writerView.layers || []).forEach((l, i) => put(`Y${i + 1}`, `writerView.layers[${i}]`, l));
  (writerView.visibleEmitters || []).forEach((e, i) => put(`V${i + 1}`, `writerView.visibleEmitters[${i}]`, e));
  (writerView.references || []).forEach((r, i) => put(`G${i + 1}`, `writerView.references[${i}]`, r));
  for (const k of Object.keys(writerView.style?.parameters || {})) put(`S-${k}`, `writerView.style.parameters.${k}`, writerView.style.parameters[k]);
  if (writerView.frame) put('FRAME', 'writerView.frame', writerView.frame);
  for (const k of ['subject', 'action', 'sceneFacts', 'authorFraming', 'dialogue']) (writerView[k] || []).forEach((t, i) => put(`T-${k}-${i + 1}`, `writerView.${k}[${i}]`, t));
  return reg;
}

// The writer's own map overrides word matching where it names a sentence exactly and cites known ids. Returns what
// was taken and what was not (unknown ids, sentences not in the prompt).
export function applyWriterMap(attribution, map, registry) {
  const report = { used: 0, unknownIds: [], notInPrompt: 0 };
  if (!attribution || !Array.isArray(map)) return report;
  const taken = new Set();
  for (const m of map) {
    const text = String(m?.sentence || '').trim();
    const ids = (Array.isArray(m?.ids) ? m.ids : []).map(String);
    // Each entry takes the next written occurrence of its sentence (x164 #3).
    const s = attribution.sentences.find((x) => !taken.has(x) && (x.text === text || x.text.replace(/^[A-Z][A-Za-z ]{1,20}:\s*/, '') === text));
    if (!s) { report.notInPrompt += 1; continue; }
    taken.add(s);
    const known = ids.filter((id) => registry[id]);
    report.unknownIds.push(...ids.filter((id) => !registry[id]));
    if (!known.length) continue;
    s.method = 'writer-map'; s.authoritative = true; s.claimIds = known;
    s.sources = known.map((id) => ({ path: registry[id].path, score: 1, owner: registry[id].owner, rule: registry[id].rule, claimId: id }));
    s.owners = [...new Set(s.sources.map((x) => x.owner))];
    report.used += 1;
  }
  const covered = attribution.sentences.filter((s) => s.method !== 'writer-own').length;
  const firm = attribution.sentences.filter((s) => s.authoritative).length;
  attribution.coverage = { ...attribution.coverage, linked: covered, firm, candidates: covered - firm, writerOwn: attribution.sentences.length - covered, writerMap: report.used };
  return report;
}

// Before the prompt is accepted (Codex x161 #3, x163): the map must exist, cite only known ids, cover every sentence of
// the Framing and Style lines (light, air, colour, the protected plan, focus and frame), and each cited id must be said
// by its sentence. Words match by their stem (five letters), and a light-result needs fewer shared stems when it is
// short, so a faithful paraphrase passes (x163: no false refusal of synonyms). Hard problems.
const LIGHT_IDS = /^(?:L\d+(?:-\d+)?|P\d|MOD|COL|AIR|EXPO|U\d+|SURF\d+|S-.+)$/;
const STOP = /^(?:from|with|into|onto|that|this|frame|direction|hardness|colour|color|results|medium|zones|physics|palette|contrast|skin|finish|null|their|there|which|while|about|under|over|than|then|very|more|less|stays?|keeps?|remains?|behind|against|beyond|past|above|below|across|toward|towards|beside|beneath|around|along|through|near)$/;
const stem = (w) => w.slice(0, 5);
const LIGHTISH = /\b(?:light|lit|lights|lighting|glow\w*|shad\w*|dark\w*|dim\w*|bright\w*|shin\w*|illumin\w*|candle\w*|lamp\w*|sun\w*|daylight|neon|haze|hazy|silhouett\w*|focus\w*|sharp\w*|blur\w*|soft\w*|black\w*|glare|reflect\w*|highlight\w*)\b/i;
const STOP3 = /^(?:her|his|its|the|and|but|for|are|one|two|all|any|out|off|she|him|who|has|had|was|own|yet)$/;
// Words that describe a light's quality, not what it does or where: one of them alone never says a result (x164 #2).
const GENERIC = /^(?:warm\w*|cool\w*|cold\w*|soft\w*|hard\w*|bright\w*|dark\w*|deep\w*|faint\w*|gentl\w*|golden|gold|light|lights|lit|lighting|subtl\w*|strong\w*|weak\w*|pale\w*|rich\w*|low|lower|high|higher|glow\w*|tones?|toned|hue|hues)$/;
// A few target words that say the same thing (x165): one class stem for each group.
const SAME = new Map(Object.entries({ visage: 'face', features: 'face', mug: 'cup', lip: 'rim', locks: 'hair', brow: 'foreh', brows: 'foreh', forehead: 'foreh' }));
const stems = (t, { content = false } = {}) => new Set(words(t).filter((w) => w.length > 2 && !STOP.test(w) && !STOP3.test(w) && (!content || !GENERIC.test(w))).map((w) => SAME.get(w) || stem(w)));
// Each written occurrence of a sentence needs its own map entry (x164 #3): entries are used up in order.
function pairSentences(sents, map) {
  const bare = (x) => String(x || '').trim().replace(/^[A-Z][A-Za-z ]{1,20}:\s*/, '');
  const used = new Set();
  return sents.map((s) => { const i = (map || []).findIndex((x, k) => !used.has(k) && (bare(x.sentence) === s || x.sentence === s)); if (i >= 0) used.add(i); return { s, m: i >= 0 ? map[i] : null }; });
}
export function writerMapCoverage(prompt, map) {
  const lines = String(prompt).split('\n').filter((l) => /^(?:Framing|Style):/.test(l));
  const sents = lines.flatMap((l) => splitSentences(l.replace(/^(?:Framing|Style):\s*/, '')).map((s) => s.text));
  const bare = (x) => String(x || '').trim().replace(/^[A-Z][A-Za-z ]{1,20}:\s*/, '');
  const mapped = pairSentences(sents, map).filter((p) => p.m && p.m.ids.length);
  return { sentences: sents, mapped: mapped.length, total: sents.length };
}
export function checkWriterMap(prompt, map, registry) {
  const hard = [];
  if (!Array.isArray(map)) return { hard: ['the writer gave no sentence map'] };
  const unknown = [...new Set(map.flatMap((m) => m.ids).filter((id) => !registry[id]))];
  if (unknown.length) hard.push(`the writer's map cites unknown ids: ${unknown.slice(0, 4).join(', ')}`);
  const bare = (x) => String(x || '').trim().replace(/^[A-Z][A-Za-z ]{1,20}:\s*/, '');
  const style = (String(prompt).match(/^Style:\s*(.*)$/m) || [])[1] || '';
  const styleSents = new Set(splitSentences(style).map((s) => s.text));
  for (const { s, m } of pairSentences(writerMapCoverage(prompt, map).sentences, map)) {
    const known = (m?.ids || []).filter((id) => registry[id]);
    // A Style sentence renders a light decision; a Framing sentence that speaks of light, shadow, brightness or focus
    // renders some decision of the view (frame, layer, source, plan, focus). A Framing sentence of the writer's own
    // with none of that may cite nothing.
    const needs = styleSents.has(s) || LIGHTISH.test(s);
    if (needs && (!known.length || (styleSents.has(s) && !known.some((id) => LIGHT_IDS.test(id))))) { hard.push(`a sentence has no decision in the writer's map: "${s.slice(0, 80)}"`); break; }
  }
  const DIR = /\b(?:left|right|above|below|behind|front|overhead|high|low|side|top|camera|frame)\b/i;
  for (const m of map) for (const id of m.ids) {
    const r = registry[id];
    if (!r) continue;
    const sent = String(m.sentence || '');
    let ok = true;
    // The protected plan and the focus sentence: the sentence is (part of) their exact text.
    // The writer's own fixed sentence for a layer that is alive (the memo prescribes it) says that layer (E-213).
    if (/^Y\d+$/.test(id) && /"alive":true/.test(r.text) && /^It is in the frame from the first frame to the last\.?$/.test(bare(sent))) ok = true;
    else if (/^P\d$/.test(id) || id === 'FOCUS') ok = r.text.includes(bare(sent).replace(/[.]+$/, '')) || bare(sent).includes(r.text.replace(/[.]+$/, ''));
    else if (/^(?:L\d+(?:-\d+)?|COL|AIR|FRAME|Y\d+|V\d+)$/.test(id)) {
      // A result made only of quality words ("Warm glow.") is matched on those words, never on nothing (x165).
      // A result needs one shared content word (what or where); quality words then count toward the rest, so "pale
      // folds" says "Pale folds alternate with shaded hollows" (Gate 1b A_3), while "warm" alone never says a result.
      const isResult = /^L\d+-\d+$/.test(id);
      const content = isResult ? stems(r.text, { content: true }) : null;
      const a = stems(r.text); const b = stems(sent);
      const shared = [...a].filter((w) => b.has(w)).length;
      const sharedContent = content ? [...content].filter((w) => b.has(w)).length : 0;
      const need = isResult ? (content.size ? (a.size >= 5 ? 2 : 1) : Math.min(2, a.size)) : 1;
      // A long result is also said when the sentence keeps one of its own content words and says its light: the same
      // sentence cites the light (Lx) and states a direction (A-211: "Warm white from high behind at frame right warms one
      // shoulder" for "One shoulder catches a little warmth against the dim shelves").
      const parent = isResult ? id.split('-')[0] : null;
      // ... and that word is the result's own target, not a thing it is set against (Codex x179: "warms the dim shelves"
      // for "One shoulder catches a little warmth against the dim shelves" shares only the backdrop).
      // Only the plain backdrop words: "against / behind / beyond / past the X" (never "across her cheek").
      // The backdrop phrase is the preposition with a pronoun ("behind her"), or with a short noun phrase that ends the
      // clause ("against the dim shelves."), never the rest of the sentence (Codex x180: "behind her form warm bokeh").
      const target = new Set([...stems(String(r.text).replace(/\b(?:against|behind|beyond|past)\s+(?:(?:the|a|an|this|that|these|those)\s+(?:[\w'-]+\s+){0,3}[\w'-]+(?=\s*(?:[,;.]|$))|(?:his|her|their|its|my|your|our)\s+(?:[\w'-]+\s+)?[\w'-]+(?=\s*(?:[,;.]|$))|(?:her|him|them|it|me|us|you)(?=\s*(?:[,;.]|$)|\s+(?:and|while|as|but)\b))/gi, ' '), { content: true })]);
      const sharedTarget = [...target].filter((w) => b.has(w)).length;
      const withLight = Boolean(parent && m.ids.includes(parent) && DIR.test(sent) && sharedTarget >= 1);
      ok = (!a.size && !isResult) || ((shared >= need || withLight) && (!isResult || !content.size || (sharedContent >= 1 && (!target.size || sharedTarget >= 1)))) || (/^L\d+$/.test(id) && DIR.test(sent) && /\b(?:light|lit|glow|sun|daylight|lamp|candle|neon|illuminat)\w*/i.test(sent));
    }
    if (!ok) { hard.push(`the writer's map says "${sent.slice(0, 60)}" renders ${id}, which it does not say`); break; }
  }
  return { hard };
}
