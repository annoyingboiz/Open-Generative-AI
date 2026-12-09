// Astra scene contract `astra-scene/5` (spec research/director-spec/spec/01-data-model.md, step 1 of
// 09-implementation-order-and-tests.md): one versioned record of what Auto-direct knew and decided for a shot, with the
// provenance of every fact. Step 1 builds it from the current crew pipeline after the prompt is written; it does not
// change the prompt. Later steps make the passes read and write it directly (step 2: portrait and durable source ids;
// step 5: the contribution graph). What step 1 cannot enforce yet is reported as a soft finding, never hidden.
import { createHash, randomUUID } from 'node:crypto';

export const SCHEMA = 'astra-scene/5';
export const PROVENANCE_KINDS = ['author', 'reference_observation', 'panel', 'atlas', 'computed', 'cinematic_addition', 'continuity', 'default'];
export const DEPARTMENT_STATES = ['pending', 'ok', 'not_required', 'failed', 'missing', 'timed_out', 'invalid', 'reduced'];
const BAD_DEPARTMENT = new Set(['pending', 'failed', 'missing', 'timed_out', 'invalid', 'reduced']);

export const sha256 = (s) => `sha256:${createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex')}`;
export const newRequestId = () => randomUUID();

// --- Exact author spans -------------------------------------------------------------------------------------------
// Matching ignores only case, Unicode form (per grapheme, so composed and decomposed letters are equal), quote/dash
// shapes and runs of whitespace; every other character must be there, in order. A match must start and end on a word
// boundary and on a grapheme boundary (a fact "f" never matches inside a ligature, "man" never inside "woman").
const FOLD = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-', ' ': ' ' };
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
const graphemes = (s) => (SEG ? [...SEG.segment(s)].map((x) => ({ g: x.segment, at: x.index })) : [...s].reduce((a, g) => { a.push({ g, at: a.length ? a[a.length - 1].at + a[a.length - 1].g.length : 0 }); return a; }, []));
const WORD = /[\p{L}\p{N}]/u;
function folded(text) {
  // The folded string, and per folded UTF-16 unit: the source offset of its grapheme, the grapheme's end, and whether
  // the unit starts / ends that grapheme's folded form (matches may only begin and end on such units).
  const src = String(text ?? '');
  const out = [];
  const from = [];
  const to = [];
  const first = [];
  const last = [];
  let lastSpace = true;
  for (const { g, at } of graphemes(src)) {
    const f0 = [...g.normalize('NFKC').toLowerCase()].map((c) => FOLD[c] || c).join('');
    const f = /^\s+$/u.test(f0) ? ' ' : f0.replace(/\s+/gu, ' ');
    if (f === ' ') { if (lastSpace) continue; lastSpace = true; } else lastSpace = false;
    for (let k = 0; k < f.length; k += 1) { out.push(f[k]); from.push(at); to.push(at + g.length); first.push(k === 0); last.push(k === f.length - 1); }
  }
  while (out.length && out[out.length - 1] === ' ') { out.pop(); from.pop(); to.pop(); first.pop(); last.pop(); }
  return { s: out.join(''), from, to, first, last };
}
const SENTENCE_END = /[.!?\n]/;

// Every occurrence of one piece in the folded text that starts and ends on word and grapheme boundaries.
function occurrences(T, p, fromIdx = 0) {
  const hits = [];
  let i = T.s.indexOf(p, fromIdx);
  while (i >= 0) {
    const j = i + p.length - 1;
    const okStart = T.first[i] && (!WORD.test(p[0]) || i === 0 || !WORD.test(T.s[i - 1]));
    const okEnd = T.last[j] && (!WORD.test(p[p.length - 1]) || j === T.s.length - 1 || !WORD.test(T.s[j + 1]));
    if (okStart && okEnd) hits.push(i);
    i = T.s.indexOf(p, i + 1);
  }
  return hits;
}

// The exact span(s) of `fact` in `text`, or null. Returns { spans: [{start,end}], start, end, ambiguous } in UTF-16
// offsets of `text`. Wrapping quotes and trailing sentence punctuation of the fact are matched when the text has them
// (so a verbatim "Stop!" keeps its "!") and are not required when it does not. A fact written with "…" (words left
// out) gives one span per piece; the pieces must be in order and inside one sentence.
export function locateSpan(text, fact) {
  const T = folded(text);
  let f0 = folded(fact).s.trim();
  const wrap = /^(["'])(.*)\1$/s.exec(f0);
  if (wrap) f0 = wrap[2];
  const pieces = f0.split(/…|\.{3}/).map((p) => p.trim()).filter(Boolean);
  if (!pieces.length) return null;
  const spans = [];
  let from = 0;
  let ambiguous = false;
  for (let n = 0; n < pieces.length; n += 1) {
    const full = pieces[n];
    const bare = full.replace(/[\s.,;:!?]+$/u, '');
    if (!bare) return null;
    // Prefer the piece with its own trailing punctuation; fall back to the bare words.
    let p = full;
    let hits = occurrences(T, p, from);
    if (!hits.length && bare !== full) { p = bare; hits = occurrences(T, p, from); }
    if (!hits.length) return null;
    if (hits.length > 1 && n === 0) ambiguous = true;
    const at = hits[0];
    if (spans.length && SENTENCE_END.test(T.s.slice(from, at))) return null;
    let endIdx = at + p.length - 1;
    // Keep closing punctuation/quote the text has right after the words when the fact ended with it.
    while (endIdx + 1 < T.s.length && p === bare && full !== bare && full.slice(bare.length).trim().includes(T.s[endIdx + 1])) endIdx += 1;
    spans.push({ start: T.from[at], end: T.to[endIdx] });
    from = endIdx + 1;
  }
  // A wrapping quote of the fact is kept when the text has it around the span.
  if (wrap && spans.length === 1) {
    const s = String(text);
    const q = wrap[1] === '"' ? /["“”„«»]/ : /['‘’‚‛]/;
    if (spans[0].start > 0 && q.test(s[spans[0].start - 1]) && q.test(s[spans[0].end] || '')) { spans[0].start -= 1; spans[0].end += 1; }
  }
  return { spans, start: spans[0].start, end: spans[spans.length - 1].end, ambiguous };
}
export const spanText = (text, loc) => loc.spans.map((s) => String(text).slice(s.start, s.end)).join(' … ');

// A typed label of a reference, without the studio's "(sent to the model as …)" note.
const labelText = (l) => String(l?.label || '').replace(/\s*\(sent to the model as [^)]*\)\s*$/i, '').trim();

// Author facts must be exact spans of what the author typed: the prompt, or the label of the reference the fact itself
// tags. Kept facts get `spans`, `sourceRef` and `provenance`; `authorText` is the exact source text. Returns the facts
// that are not exact spans (the caller decides: step 1 asks the director once more, then fails — never drops them).
// Replaces the ≈60 % word-overlap match (Codex x131 G22, x134).
export function exactAuthorFacts(analysis, typed, labels = []) {
  const kept = [];
  const missing = [];
  const lab = (Array.isArray(labels) ? labels : []).map((l) => ({ tag: `@${String(l?.tag || '').replace(/^@/, '').toLowerCase()}`, text: labelText(l) })).filter((l) => l.text);
  for (const f of analysis.facts) {
    let loc = locateSpan(typed, f.original);
    let sourceRef = 'prompt';
    let base = String(typed ?? '');
    if (!loc) {
      const own = new Set((f.tags || []).map((t) => String(t).toLowerCase()));
      for (const l of lab.filter((x) => own.has(x.tag))) {
        const s = locateSpan(l.text, f.original);
        if (s) { loc = s; sourceRef = `label:${l.tag}`; base = l.text; break; }
      }
    }
    if (!loc) { missing.push(f); continue; }
    f.spans = loc.spans;
    f.span = { start: loc.start, end: loc.end };
    f.sourceRef = sourceRef;
    f.authorText = spanText(base, loc);
    f.provenance = { kind: 'author', sourceId: `author:${f.id}`, sourceRef, sourceSpan: f.span, confidence: 1, locked: sourceRef === 'prompt', derivedFrom: [], pass: 'B', ...(loc.ambiguous ? { ambiguous: true } : {}) };
    kept.push(f);
  }
  return { kept, missing };
}

// --- Provenance of scene records ------------------------------------------------------------------------------------
// The director's `source` labels mapped to spec kinds. A record the director calls the author's is author only when its
// name is an exact span of the typed text; otherwise it is reported as an unconfirmed claim. `astra-inference` is not a
// spec kind: it is reported as an inference (step 2 replaces it with the portrait's evidence; G17).
function provenanceOf(rec, { typed, idPrefix, pass = 'B' }) {
  const src = rec?.source || 'astra-inference';
  const sourceId = `${idPrefix}:${rec?.id}`;
  const base = { sourceId, sourceRef: null, sourceSpan: null, locked: false, derivedFrom: [], pass };
  if (src === 'user-text' || src === 'task-lock') {
    // The director's names add articles ("the wooden table" for "a wooden table") and singulars ("pendant lamp" for
    // "pendant lamps"): the name without a leading article/possessive, and its plural/singular, are tried as well.
    const variants = (n) => {
      const core = String(n).trim().replace(/^(?:the|a|an|her|his|their|its|our|my|your)\s+/i, '');
      return [String(n), core, `${core}s`, `${core}es`, core.replace(/(?:es|s)$/i, '')];
    };
    for (const n of [rec?.name, ...(rec?.aliases || []), rec?.kind].filter((x) => x && String(x).length >= 3).flatMap(variants).filter((x) => x.length >= 3)) {
      const loc = locateSpan(typed, n);
      if (loc) return { ...base, kind: 'author', sourceRef: 'prompt', sourceSpan: { start: loc.start, end: loc.end }, confidence: 1, locked: true };
    }
    return { ...base, kind: 'default', confidence: 0.5, claimedAuthor: true };
  }
  if (src === 'reference-role' || src === 'reference-observation') {
    const ref = rec?.refTag || (rec?.referenceTags || [])[0] || null;
    return { ...base, kind: 'reference_observation', sourceRef: ref, confidence: 0.8, ...(ref ? {} : { noReference: true }) };
  }
  if (src === 'panel') return { ...base, kind: 'panel', sourceRef: 'panel', confidence: 1 };
  if (src === 'measured') return { ...base, kind: 'computed', sourceRef: 'depth', confidence: 0.9, pass: 'D', derivedFrom: ['measure:depth'] };
  return { ...base, kind: 'default', confidence: 0.5, inferred: true };
}

const refId = (tag) => (tag ? `ref:${String(tag).replace(/^@/, '').toLowerCase()}` : null);

// --- Build ----------------------------------------------------------------------------------------------------------
export function buildContract({ requestId, typed, labels = [], roles = {}, analysis, director, plan, map, departments, prompt, look, target }) {
  const A = analysis || {};
  const entities = A.scene?.entities || [];
  const entIds = new Set(entities.map((e) => e.id));
  const facts = (A.facts || []).map((f) => ({
    id: `author:${f.id}`, block: f.block, original: f.authorText ?? f.original, normalized: f.normalized || null,
    polarity: f.polarity === 'negative' ? 'negative' : 'positive', required: Boolean(f.required), verbatim: Boolean(f.verbatim),
    span: f.span || null, spans: f.spans || (f.span ? [f.span] : []), entityIds: [], sourceIds: [], referenceTags: f.tags || [], provenance: f.provenance || null,
  }));
  const references = (A.scene?.references || []).map((r) => {
    const uiRole = roles[String(r.tag).toLowerCase()];
    return {
      id: refId(r.tag), tag: r.tag, mediaType: 'image', role: r.role, roleAuthority: uiRole ? 'ui' : 'astra',
      contributes: r.contributes || [], excludes: r.excludes || [], observationIds: (r.entityIds || []).filter((x) => entIds.has(x)).map((x) => `object:${x}`),
      sourceCamera: r.view ? { position: r.view.from, lookDirection: r.view.lookAt || null, heightClass: null, confidence: null } : null,
      provenance: uiRole
        ? { kind: 'panel', sourceId: `ui-role:${r.tag}`, sourceRef: 'ui', sourceSpan: null, confidence: 1, locked: true, derivedFrom: [], pass: 'P0' }
        : { kind: 'reference_observation', sourceId: `ref-role:${r.tag}`, sourceRef: r.tag, sourceSpan: null, confidence: 0.8, locked: false, derivedFrom: [], pass: 'B' },
    };
  });
  const stableObjects = entities.filter((e) => e.kind !== 'person').map((e) => ({
    id: `object:${e.id}`, name: e.name, aliases: e.aliases || [], kind: e.kind, placePosition: e.sceneCoord || null, anchor: e.anchor || null,
    anchors: [], surfaces: e.surfaceIds || [], referenceBoxes: e.refBox ? [{ tag: e.refTag, box: e.refBox }] : [], referenceTags: e.referenceTags || [],
    provenance: provenanceOf(e, { typed, idPrefix: 'object' }),
  }));
  const subjects = entities.filter((e) => e.kind === 'person').map((e) => ({
    id: `subject:${e.id}`, kind: 'person', name: e.name, identityReferenceId: refId(e.refTag),
    appearanceFactIds: facts.filter((f) => f.block === 'subject').map((f) => f.id),
    placePosition: { supportObjectId: A.shot?.supportEntityId ? `object:${A.shot.supportEntityId}` : null, relativeTo: [] },
    pose: null, gaze: null, actionBeats: [], provenance: provenanceOf(e, { typed, idPrefix: 'subject' }),
  }));
  // Visible in this shot: the writer view lists visible sources by their entity's name (step 1 has no ids there yet;
  // sources behind the focus are hidden from the writer, so their visibility is unknown here).
  const nameOf = new Map(entities.map((e) => [e.id, String(e.name || '').toLowerCase()]));
  const visible = new Map((map?.writerView?.visibleEmitters || []).map((v) => [String(v.name || '').toLowerCase(), v]));
  const sources = (A.scene?.emitters || []).map((m) => {
    const v = m.entityId ? visible.get(nameOf.get(m.entityId)) : null;
    return {
      id: `light:${m.id}`, kind: m.kind, entityId: m.entityId ? `object:${m.entityId}` : null, groupId: null,
      state: m.state, stateAuthority: m.source === 'user-text' || m.source === 'task-lock' ? 'author' : 'reference-or-inference',
      placePosition: { coord: m.sceneCoord || null, coordMode: m.coordMode, anchor: m.anchor || null },
      physical: { colour: m.colour || null, hardness: m.hardness || null, size: m.size || null, spread: m.reach || null },
      shots: { 'shot:1': { visible: v ? true : null, visibilityConfidence: null, frameRegion: v?.region || null, depth: v?.where || null, visibleAppearance: v?.looks || null, contributionIds: [] } },
      provenance: provenanceOf({ ...m, name: m.entityId ? nameOf.get(m.entityId) : m.kind }, { typed, idPrefix: 'light' }),
    };
  });
  const contributions = [];
  const cinematicAdditions = [];
  for (const c of plan?.contributions || []) {
    const id = `contribution:${c.id}`;
    const results = (c.targetResults || []).map((t) => ({ targetEntityId: t.entityId ? `${entities.find((e) => e.id === t.entityId)?.kind === 'person' ? 'subject' : 'object'}:${t.entityId}` : null, targetSurfaceId: t.surfaceId || null, effect: t.effect }));
    if (c.kind === 'creative-unseen' && !c.emitterId) {
      // An invisible film light: its own record, never a fixture; bound to the source that motivates it, if any.
      const add = { id: `addition:${c.id}`, visibleFixture: false, motivationSourceId: c.motivationEmitterId ? `light:${c.motivationEmitterId}` : null, direction: c.sceneDirection || null, hardness: c.hardness || null, colour: c.colour || null };
      cinematicAdditions.push(add);
      contributions.push({ id, sourceId: add.id, shotId: 'shot:1', kind: c.kind, role: c.role || null, path: (c.pathSurfaceIds || []).map((s) => ({ kind: 'via', surfaceId: s })), results, hardness: c.hardness || null, colour: c.colour || null,
        provenance: { kind: 'cinematic_addition', sourceId: id, sourceRef: 'C1', sourceSpan: null, confidence: 0.7, locked: false, derivedFrom: add.motivationSourceId ? [add.motivationSourceId] : [], pass: 'C1', motivation: add.motivationSourceId } });
      continue;
    }
    const src = c.emitterId || c.motivationEmitterId || null;
    contributions.push({ id, sourceId: src ? `light:${src}` : null, shotId: 'shot:1', kind: c.kind, role: c.role || null, path: (c.pathSurfaceIds || []).map((s) => ({ kind: 'via', surfaceId: s })), results, hardness: c.hardness || null, colour: c.colour || null,
      provenance: { kind: 'computed', sourceId: id, sourceRef: 'C1', sourceSpan: null, confidence: 0.7, locked: false, derivedFrom: src ? [`light:${src}`] : [], pass: 'C1' } });
  }
  for (const k of contributions) { const s = sources.find((x) => x.id === k.sourceId); if (s) s.shots['shot:1'].contributionIds.push(k.id); }
  const d = map?.debug || {};
  const reviewed = String(prompt ?? '');
  const lookFingerprint = sha256(JSON.stringify(look || null));
  const env = A.scene?.environment || {};
  return {
    schema: SCHEMA,
    requestId: requestId || newRequestId(),
    target: { family: 'seedance', model: target?.model || null, provider: target?.provider || null, mode: target?.mode || null, durationSeconds: target?.duration ?? null, aspect: target?.aspect || null },
    author: {
      originalText: String(typed ?? ''), labels: (labels || []).map((l) => ({ tag: l.tag, label: labelText(l) })), facts,
      verbatimSpans: facts.filter((f) => f.verbatim).flatMap((f) => f.spans), explicitNegatives: facts.filter((f) => f.polarity === 'negative').map((f) => ({ factId: f.id, spans: f.spans })),
      unresolvedConflicts: [],
    },
    references,
    place: { id: 'place:p1', basis: A.scene?.basis ? { id: 'place:b1', originObjectId: A.scene.basis.from ? `object:${A.scene.basis.from}` : null, axisToObjectId: A.scene.basis.to ? `object:${A.scene.basis.to}` : null, up: 'gravity' } : null,
      insideOutside: env.insideOutside || null, scaleClass: env.scale || null, timeOfDay: env.timeOfDay || null, materials: [], stableObjectIds: stableObjects.map((o) => o.id), uncertainties: [] },
    subjects,
    stableObjects,
    shots: [{ id: 'shot:1', time: { start: 0, end: target?.duration ?? null },
      camera: { placePosition: null, lookAtSubjectId: subjects[0]?.id || null, shotSize: d.shot || null, height: null, angle: null, behaviour: null, movement: null, viewRelationToReference: null, focalMm: d.f ?? null, aperture: d.n ?? null },
      composition: null, depthPlanes: [], focus: { mode: map?.writerView?.focus?.mode || null, targetEntityId: null, targetSurfaceId: null, transitions: [] } }],
    lightInventory: { sources, groups: [], cinematicAdditions, contributions },
    atlas: { featureVector: null, candidates: [], selectedTechniqueIds: [], archetypes: director?.archetypes || [], selectionVersion: 'crew/3.2-words' },
    engine: { registryVersion: null, lookFingerprint, settings: look || null, phrases: [], suppressed: [], note: 'Step 1: engine phrases are still added at send time (look.js); they move before writing in step 4.' },
    departments: departments || {},
    assembly: { writerDraft: null, reviewedPrompt: reviewed, providerPrompt: null, authorFactCoverage: {}, sourceMentionPlan: {}, enginePhraseCoverage: {}, promptHash: sha256(reviewed), reviewedLookFingerprint: lookFingerprint, providerBytesHash: null },
    status: { state: 'validated', pass: 'F', departmentStates: Object.fromEntries(Object.entries(departments || {}).map(([k, v]) => [k, v?.state || null])), errors: [], warnings: [], userMessage: null },
  };
}

// --- Validate (spec 07-checks.md §2–4 and what step 1 can check of §5) -----------------------------------------------
// Returns { hard: [], soft: [] } with record ids in every message. Soft findings name what a later step enforces.
export function validateContract(c) {
  const hard = [];
  const soft = [];
  if (!c || typeof c !== 'object') return { hard: ['contract: missing'], soft };
  if (c.schema !== SCHEMA) hard.push(`contract: schema is ${c.schema}, expected ${SCHEMA}`);
  const SHAPE = {
    '': ['schema', 'requestId', 'target', 'author', 'references', 'place', 'subjects', 'stableObjects', 'shots', 'lightInventory', 'atlas', 'engine', 'departments', 'assembly', 'status'],
    author: ['originalText', 'facts', 'verbatimSpans', 'explicitNegatives', 'unresolvedConflicts'],
    place: ['id', 'basis', 'insideOutside', 'scaleClass', 'materials', 'stableObjectIds', 'uncertainties'],
    lightInventory: ['sources', 'groups', 'cinematicAdditions', 'contributions'],
    atlas: ['featureVector', 'candidates', 'selectedTechniqueIds', 'selectionVersion'],
    engine: ['registryVersion', 'lookFingerprint', 'settings', 'phrases', 'suppressed'],
    assembly: ['writerDraft', 'reviewedPrompt', 'providerPrompt', 'authorFactCoverage', 'sourceMentionPlan', 'enginePhraseCoverage', 'promptHash', 'reviewedLookFingerprint', 'providerBytesHash'],
    status: ['state', 'pass', 'departmentStates', 'errors', 'warnings', 'userMessage'],
  };
  for (const [path, keys] of Object.entries(SHAPE)) {
    const obj = path ? c[path] : c;
    if (!obj || typeof obj !== 'object') { if (path) hard.push(`contract: ${path} missing`); continue; }
    for (const k of keys) if (!(k in obj)) hard.push(`contract: field ${path ? `${path}.` : ''}${k} missing`);
  }
  if (!c.requestId) hard.push('contract: no requestId');
  const seen = new Set();
  const unique = (id, where) => { if (!id) { hard.push(`${where}: no id`); return; } if (seen.has(id)) hard.push(`${id}: duplicate id`); seen.add(id); };
  const prov = (rec, where) => {
    const p = rec?.provenance;
    if (!p || typeof p !== 'object') { hard.push(`${where}: no provenance`); return; }
    if (!PROVENANCE_KINDS.includes(p.kind)) hard.push(`${where}: provenance kind ${p.kind} not allowed`);
    if (!p.sourceId) hard.push(`${where}: provenance without sourceId`);
    if (p.kind === 'author' && !p.sourceSpan) hard.push(`${where}: author provenance without an exact span`);
    if (p.kind === 'computed' && !(p.derivedFrom || []).length) soft.push(`${where}: computed without its inputs (step 5)`);
    if (p.claimedAuthor) soft.push(`${where}: the director called it the author's, but it is not in the typed text (kept as unconfirmed; step 2)`);
    if (p.inferred) soft.push(`${where}: inferred by Astra, no author or reference evidence (G17; step 2)`);
    if (p.noReference) soft.push(`${where}: reference observation without its reference tag (step 2)`);
    if (p.ambiguous) soft.push(`${where}: the author's words occur more than once; the first occurrence is used`);
  };
  const text = String(c.author?.originalText ?? '');
  const labels = new Map((c.author?.labels || []).map((l) => [`label:@${String(l.tag).replace(/^@/, '').toLowerCase()}`, String(l.label ?? '')]));
  for (const f of c.author?.facts || []) {
    const where = f.id || 'author fact';
    unique(f.id, 'author fact');
    prov(f, where);
    if (f.provenance && f.provenance.kind !== 'author') hard.push(`${where}: an author fact with ${f.provenance.kind} provenance`);
    const spans = f.spans || [];
    if (!spans.length || spans.some((s) => !Number.isInteger(s?.start) || !Number.isInteger(s?.end) || s.end <= s.start)) { hard.push(`${where}: no exact span`); continue; }
    const base = f.provenance?.sourceRef && f.provenance.sourceRef !== 'prompt' ? labels.get(f.provenance.sourceRef) : text;
    if (base == null || spans.some((s) => s.end > base.length)) { hard.push(`${where}: span outside the author's text`); continue; }
    if (spans.map((s) => base.slice(s.start, s.end)).join(' … ') !== f.original) hard.push(`${where}: original is not byte-identical to the author's text at its spans`);
  }
  for (const r of c.references || []) { unique(r.id, 'reference'); prov(r, r.id || 'reference'); if (!/^@/.test(String(r.tag || ''))) hard.push(`${r.id}: reference without a tag`); }
  for (const o of c.stableObjects || []) { unique(o.id, 'object'); prov(o, o.id || 'object'); }
  for (const s of c.subjects || []) { unique(s.id, 'subject'); prov(s, s.id || 'subject'); }
  const additions = new Set((c.lightInventory?.cinematicAdditions || []).map((a) => a.id));
  for (const a of c.lightInventory?.cinematicAdditions || []) { unique(a.id, 'addition'); if (a.visibleFixture !== false) hard.push(`${a.id}: a cinematic addition must not be a visible fixture`); }
  const sourceIds = new Set();
  for (const s of c.lightInventory?.sources || []) {
    unique(s.id, 'light'); sourceIds.add(s.id); prov(s, s.id || 'light');
    if (!['on', 'off'].includes(s.state)) hard.push(`${s.id}: unresolved state`);
    const sh = s.shots?.['shot:1'] || {};
    if (s.state === 'off' && (sh.contributionIds || []).length) hard.push(`${s.id}: a source that is off lights something`);
    if (s.state === 'on' && !(sh.contributionIds || []).length && !s.noReachReason) soft.push(`${s.id}: an active source with no contribution and no reason (step 5)`);
    if (sh.visible == null) soft.push(`${s.id}: visibility in this shot unknown (step 2)`);
    if (sh.visible === true && !sh.frameRegion) soft.push(`${s.id}: visible without a frame region (step 2)`);
  }
  for (const k of c.lightInventory?.contributions || []) {
    unique(k.id, 'contribution'); prov(k, k.id || 'contribution');
    if (k.sourceId && !sourceIds.has(k.sourceId) && !additions.has(k.sourceId)) hard.push(`${k.id}: source ${k.sourceId} is not in the inventory`);
    if (!k.sourceId) soft.push(`${k.id}: a light result without a source (hard from step 5)`);
  }
  for (const [name, d] of Object.entries(c.departments || {})) {
    if (!DEPARTMENT_STATES.includes(d?.state)) hard.push(`department ${name}: unknown state ${d?.state}`);
    else if (BAD_DEPARTMENT.has(d.state)) hard.push(`department ${name}: ${d.state}`);
  }
  if (!c.assembly?.reviewedPrompt) hard.push('assembly: no reviewed prompt');
  else if (c.assembly.promptHash !== sha256(c.assembly.reviewedPrompt)) hard.push('assembly: prompt hash does not match the prompt');
  return { hard, soft };
}
