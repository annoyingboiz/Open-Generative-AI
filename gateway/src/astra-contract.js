// Astra scene contract `astra-scene/5` (spec research/director-spec/spec/01-data-model.md, step 1 of
// 09-implementation-order-and-tests.md): one versioned record of what Auto-direct knew and decided for a shot, with the
// provenance of every fact. Step 1 builds it from the current crew pipeline after the prompt is written; it does not
// change the prompt. Later steps make the passes read and write it directly.
import { createHash } from 'node:crypto';

export const SCHEMA = 'astra-scene/5';
export const PROVENANCE_KINDS = ['author', 'reference_observation', 'panel', 'atlas', 'computed', 'cinematic_addition', 'continuity', 'default'];
export const DEPARTMENT_STATES = ['ok', 'not_required', 'failed', 'missing', 'timed_out', 'invalid', 'reduced'];
const BAD_DEPARTMENT = new Set(['failed', 'missing', 'timed_out', 'invalid', 'reduced']);

export const sha256 = (s) => `sha256:${createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex')}`;

// --- Exact author spans -------------------------------------------------------------------------------------------
// Matching ignores only case, Unicode form, quote/dash shapes and runs of whitespace; every other character must be
// there, in order. A fact written with "…" (words left out) must have each piece in the text, in order.
const FOLD = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-', ' ': ' ' };
function folded(text) {
  // Returns the folded string and, for each folded character, the offset of the source character it came from.
  const out = [];
  const map = [];
  const src = String(text ?? '');
  let i = 0;
  let lastSpace = true;
  for (const ch of src) {
    const n = ch.normalize('NFKC').toLowerCase();
    for (const c0 of n) {
      const c = FOLD[c0] || c0;
      if (/\s/u.test(c)) {
        if (!lastSpace) { out.push(' '); map.push(i); }
        lastSpace = true;
      } else { for (let k = 0; k < c.length; k += 1) { out.push(c[k]); map.push(i); } lastSpace = false; }
    }
    i += ch.length;
  }
  while (out.length && out[out.length - 1] === ' ') { out.pop(); map.pop(); }
  return { s: out.join(''), map, end: src.length };
}

// The exact span of `fact` in `text`, or null. Trailing sentence punctuation and wrapping quotes of the fact are not
// required. Returns { start, end } in UTF-16 offsets of `text`.
export function locateSpan(text, fact) {
  const T = folded(text);
  // Wrapping quotes around the whole fact and trailing sentence punctuation are not required.
  let f0 = folded(fact).s.trim();
  const wrap = /^(["'])(.*)\1$/s.exec(f0);
  if (wrap) f0 = wrap[2];
  const pieces = f0.split(/…|\.{3}/).map((p) => p.replace(/[\s.,;:!?]+$/g, '').trim()).filter(Boolean);
  if (!pieces.length) return null;
  let from = 0;
  let start = null;
  let end = null;
  for (const p of pieces) {
    const at = T.s.indexOf(p, from);
    if (at < 0) return null;
    if (start == null) start = T.map[at];
    const lastIdx = at + p.length - 1;
    const next = lastIdx + 1 < T.map.length ? T.map[lastIdx + 1] : T.end;
    // End offset: just after the last matched source character (before any following space).
    end = T.map[lastIdx] + 1;
    while (end < next && /[\uDC00-\uDFFF]/.test(String(text)[end])) end += 1;
    from = at + p.length;
  }
  return { start, end };
}

// Keeps only author facts whose `original` is an exact span of what the author typed (the prompt) or of a reference
// label they typed. Adds `span`, `sourceRef` and `provenance` to each kept fact. Returns the dropped facts.
// Replaces the ≈60 % word-overlap match (Codex x131 G22).
export function exactAuthorFacts(analysis, typed, labels = []) {
  const kept = [];
  const dropped = [];
  const lab = (Array.isArray(labels) ? labels : []).map((l) => ({ tag: String(l?.tag || ''), text: String(l?.label || '') })).filter((l) => l.text.trim());
  for (const f of analysis.facts) {
    let span = locateSpan(typed, f.original);
    let sourceRef = 'prompt';
    let original = span ? String(typed).slice(span.start, span.end) : null;
    if (!span) {
      for (const l of lab) {
        const s = locateSpan(l.text, f.original);
        if (s) { span = s; sourceRef = `label:@${l.tag.replace(/^@/, '')}`; original = l.text.slice(s.start, s.end); break; }
      }
    }
    if (!span) { dropped.push(f); continue; }
    f.span = span;
    f.sourceRef = sourceRef;
    f.authorText = original;
    f.provenance = { kind: 'author', sourceId: `author:${f.id}`, sourceRef, sourceSpan: span, confidence: 1, locked: true, derivedFrom: [], pass: 'B' };
    kept.push(f);
  }
  analysis.facts = kept;
  return dropped;
}

// --- Provenance of scene records ------------------------------------------------------------------------------------
// The director's `source` labels mapped to spec kinds. An entity the director calls the author's is author only when its
// name is an exact span of the typed text; otherwise it is kept as an unconfirmed claim (kind default) — never promoted.
function provenanceOf(rec, { typed, idPrefix }) {
  const src = rec?.source || 'astra-inference';
  const sourceId = `${idPrefix}:${rec?.id}`;
  if (src === 'user-text' || src === 'task-lock') {
    const names = [rec?.name, ...(rec?.aliases || []), rec?.kind].filter(Boolean);
    for (const n of names) {
      const span = n && String(n).length >= 3 ? locateSpan(typed, n) : null;
      if (span) return { kind: 'author', sourceId, sourceRef: 'prompt', sourceSpan: span, confidence: 1, locked: true, derivedFrom: [], pass: 'B' };
    }
    return { kind: 'default', sourceId, sourceRef: null, sourceSpan: null, confidence: 0.5, locked: false, derivedFrom: [], pass: 'B', claimedAuthor: true };
  }
  if (src === 'reference-role' || src === 'reference-observation') {
    const ref = rec?.refTag || (rec?.referenceTags || [])[0] || null;
    return { kind: 'reference_observation', sourceId, sourceRef: ref, sourceSpan: null, confidence: 0.8, locked: false, derivedFrom: [], pass: 'B' };
  }
  if (src === 'panel') return { kind: 'panel', sourceId, sourceRef: 'panel', sourceSpan: null, confidence: 1, locked: false, derivedFrom: [], pass: 'B' };
  if (src === 'measured') return { kind: 'computed', sourceId, sourceRef: 'depth', sourceSpan: null, confidence: 0.9, locked: false, derivedFrom: [], pass: 'D' };
  return { kind: 'default', sourceId, sourceRef: null, sourceSpan: null, confidence: 0.5, locked: false, derivedFrom: [], pass: 'B', inferred: true };
}

// --- Build ----------------------------------------------------------------------------------------------------------
export function buildContract({ requestId, typed, labels = [], roles = {}, analysis, director, plan, map, departments, prompt, look, target }) {
  const A = analysis;
  const facts = (A?.facts || []).map((f) => ({
    id: `author:${f.id}`, block: f.block, original: f.authorText ?? f.original, normalized: f.normalized || null,
    polarity: 'positive', required: Boolean(f.required), verbatim: Boolean(f.verbatim), span: f.span || null,
    referenceTags: f.tags || [], provenance: f.provenance || null,
  }));
  const refs = (A?.scene?.references || []).map((r) => {
    const uiRole = roles[String(r.tag).toLowerCase()];
    return {
      id: `ref:${String(r.tag).replace(/^@/, '').toLowerCase()}`, tag: r.tag, mediaType: 'image', role: r.role,
      roleAuthority: uiRole ? 'author' : 'astra', contributes: r.contributes || [], excludes: r.excludes || [],
      sourceCamera: r.view ? { position: r.view.from, lookDirection: r.view.lookAt || null } : null,
      provenance: uiRole
        ? { kind: 'author', sourceId: `ui-role:${r.tag}`, sourceRef: 'ui', sourceSpan: null, confidence: 1, locked: true, derivedFrom: [], pass: 'P0' }
        : { kind: 'reference_observation', sourceId: `ref-role:${r.tag}`, sourceRef: r.tag, sourceSpan: null, confidence: 0.8, locked: false, derivedFrom: [], pass: 'B' },
    };
  });
  const entities = A?.scene?.entities || [];
  const stableObjects = entities.filter((e) => e.kind !== 'person').map((e) => ({
    id: `object:${e.id}`, name: e.name, aliases: e.aliases || [], kind: e.kind, placePosition: e.sceneCoord || null, anchor: e.anchor || null,
    referenceTags: e.referenceTags || [], provenance: provenanceOf(e, { typed, idPrefix: 'object' }),
  }));
  const subjects = entities.filter((e) => e.kind === 'person').map((e) => ({
    id: `subject:${e.id}`, kind: 'person', name: e.name, identityReferenceId: e.refTag ? `ref:${String(e.refTag).replace(/^@/, '').toLowerCase()}` : null,
    placePosition: { supportObjectId: A?.shot?.supportEntityId ? `object:${A.shot.supportEntityId}` : null, relativeTo: [] },
    provenance: provenanceOf(e, { typed, idPrefix: 'subject' }),
  }));
  // Visible in this shot: the writer view lists visible sources by their entity's name (step 1 has no ids there yet;
  // sources behind the focus are hidden from the writer, so their visibility is unknown here).
  const nameOf = new Map(entities.map((e) => [e.id, String(e.name || '').toLowerCase()]));
  const visible = new Map((map?.writerView?.visibleEmitters || []).map((v) => [String(v.name || '').toLowerCase(), v]));
  const sources = (A?.scene?.emitters || []).map((m) => {
    const v = m.entityId ? visible.get(nameOf.get(m.entityId)) : null;
    return {
      id: `light:${m.id}`, kind: m.kind, entityId: m.entityId ? `object:${m.entityId}` : null, groupId: null,
      state: m.state, stateAuthority: m.source === 'user-text' || m.source === 'task-lock' ? 'author' : 'reference-or-inference',
      placePosition: { coord: m.sceneCoord || null, coordMode: m.coordMode, anchor: m.anchor || null },
      physical: { colour: m.colour || null, hardness: m.hardness || null, size: m.size || null, reach: m.reach || null },
      shots: { 'shot:1': { visible: v ? true : null, frameRegion: v?.region || null, depth: v?.where || null, visibleAppearance: v?.looks || null, contributionIds: [] } },
      provenance: provenanceOf({ ...m, name: m.entityId ? nameOf.get(m.entityId) : m.kind }, { typed, idPrefix: 'light' }),
    };
  });
  const contributions = (plan?.contributions || []).map((c) => {
    const src = c.emitterId || c.motivationEmitterId || null;
    const id = `contribution:${c.id}`;
    return {
      id, sourceId: src ? `light:${src}` : null, shotId: 'shot:1', kind: c.kind, role: c.role || null,
      provenance: { kind: c.kind === 'creative-unseen' ? 'cinematic_addition' : 'computed', sourceId: id, sourceRef: 'C1', sourceSpan: null, confidence: 0.7, locked: false, derivedFrom: src ? [`light:${src}`] : [], pass: 'C1', ...(c.kind === 'creative-unseen' ? { motivation: c.motivationEmitterId ? `light:${c.motivationEmitterId}` : null } : {}) },
    };
  });
  for (const k of contributions) { const s = sources.find((x) => x.id === k.sourceId); if (s) s.shots['shot:1'].contributionIds.push(k.id); }
  const d = map?.debug || {};
  const reviewed = String(prompt ?? '');
  const lookFingerprint = sha256(JSON.stringify(look || null));
  return {
    schema: SCHEMA,
    requestId: requestId || null,
    target: { family: 'seedance', model: target?.model || null, provider: target?.provider || null, mode: target?.mode || null, durationSeconds: target?.duration ?? null, aspect: target?.aspect || null },
    author: { originalText: String(typed ?? ''), labels: (labels || []).map((l) => ({ tag: l.tag, label: l.label })), facts, verbatimSpans: facts.filter((f) => f.verbatim).map((f) => f.span), explicitNegatives: [], unresolvedConflicts: [], droppedFacts: (A?.droppedFacts || []) },
    references: refs,
    place: { id: 'place:p1', insideOutside: A?.scene?.environment?.insideOutside || null, scaleClass: A?.scene?.environment?.scale || null, timeOfDay: A?.scene?.environment?.timeOfDay || null, stableObjectIds: stableObjects.map((o) => o.id), uncertainties: [] },
    subjects,
    stableObjects,
    shots: [{ id: 'shot:1', time: { start: 0, end: target?.duration ?? null }, camera: { shotSize: d.shot || null, focalMm: d.f ?? null, aperture: d.n ?? null }, focus: { mode: map?.writerView?.focus?.mode || null } }],
    lightInventory: { sources, groups: [], cinematicAdditions: contributions.filter((c) => c.provenance.kind === 'cinematic_addition').map((c) => c.id), contributions },
    atlas: { archetypes: director?.archetypes || [], selectionVersion: 'crew/3.1-words' },
    engine: { registryVersion: null, lookFingerprint, settings: look || null, phrases: [], suppressed: [], note: 'Step 1: engine phrases are still added at send time (look.js); moved before writing in step 4.' },
    departments: departments || {},
    assembly: { writerDraft: null, reviewedPrompt: reviewed, providerPrompt: null, promptHash: sha256(reviewed), reviewedLookFingerprint: lookFingerprint, providerBytesHash: null },
    status: { state: 'validated', pass: 'F', departmentStates: Object.fromEntries(Object.entries(departments || {}).map(([k, v]) => [k, v?.state || null])), errors: [], warnings: [], userMessage: null },
  };
}

// --- Validate (spec 07-checks.md §2–4, the parts step 1 can check) ---------------------------------------------------
// Returns { hard: [], soft: [] } with record ids in every message.
export function validateContract(c) {
  const hard = [];
  const soft = [];
  const keys = ['schema', 'requestId', 'target', 'author', 'references', 'place', 'subjects', 'stableObjects', 'shots', 'lightInventory', 'atlas', 'engine', 'departments', 'assembly', 'status'];
  if (!c || typeof c !== 'object') return { hard: ['contract: missing'], soft };
  if (c.schema !== SCHEMA) hard.push(`contract: schema is ${c.schema}, expected ${SCHEMA}`);
  for (const k of keys) if (!(k in c)) hard.push(`contract: field ${k} missing`);
  const prov = (rec, where) => {
    const p = rec?.provenance;
    if (!p || typeof p !== 'object') { hard.push(`${where}: no provenance`); return; }
    if (!PROVENANCE_KINDS.includes(p.kind)) hard.push(`${where}: provenance kind ${p.kind} not allowed`);
    if (!p.sourceId) hard.push(`${where}: provenance without sourceId`);
    if (p.claimedAuthor) soft.push(`${where}: the director called it the author's, but it is not in the typed text (kept as unconfirmed)`);
    if (p.inferred) soft.push(`${where}: inferred by Astra (no author or reference evidence)`);
  };
  const text = String(c.author?.originalText ?? '');
  const labelText = new Map((c.author?.labels || []).map((l) => [`label:@${String(l.tag).replace(/^@/, '')}`, String(l.label ?? '')]));
  for (const f of c.author?.facts || []) {
    const where = f.id || 'author fact';
    prov(f, where);
    if (f.provenance && f.provenance.kind !== 'author') hard.push(`${where}: an author fact with ${f.provenance.kind} provenance`);
    const s = f.span;
    if (!s || !Number.isInteger(s.start) || !Number.isInteger(s.end) || s.end <= s.start) { hard.push(`${where}: no exact span`); continue; }
    const base = f.provenance?.sourceRef && f.provenance.sourceRef !== 'prompt' ? labelText.get(f.provenance.sourceRef) : text;
    if (base == null || s.end > base.length) { hard.push(`${where}: span outside the author's text`); continue; }
    if (base.slice(s.start, s.end) !== f.original) hard.push(`${where}: original is not byte-identical to the author's text at its span`);
  }
  for (const r of c.references || []) prov(r, r.id || 'reference');
  for (const o of c.stableObjects || []) prov(o, o.id || 'object');
  for (const s of c.subjects || []) prov(s, s.id || 'subject');
  const sourceIds = new Set((c.lightInventory?.sources || []).map((s) => s.id));
  for (const s of c.lightInventory?.sources || []) { prov(s, s.id || 'light'); if (!['on', 'off'].includes(s.state)) hard.push(`${s.id}: unresolved state`); }
  for (const k of c.lightInventory?.contributions || []) {
    prov(k, k.id || 'contribution');
    if (k.sourceId && !sourceIds.has(k.sourceId)) hard.push(`${k.id}: source ${k.sourceId} is not in the inventory`);
    if (!k.sourceId && k.provenance?.kind !== 'cinematic_addition') soft.push(`${k.id}: a light result without a source`);
  }
  for (const [name, d] of Object.entries(c.departments || {})) {
    if (!DEPARTMENT_STATES.includes(d?.state)) hard.push(`department ${name}: unknown state ${d?.state}`);
    else if (BAD_DEPARTMENT.has(d.state)) hard.push(`department ${name}: ${d.state}`);
  }
  if (!c.assembly?.reviewedPrompt) hard.push('assembly: no reviewed prompt');
  else if (c.assembly.promptHash !== sha256(c.assembly.reviewedPrompt)) hard.push('assembly: prompt hash does not match the prompt');
  return { hard, soft };
}
