// Astra scene contract `astra-scene/5` (spec research/director-spec/spec/01-data-model.md, step 1 of
// 09-implementation-order-and-tests.md): one versioned record of what Auto-direct knew and decided for a shot, with the
// provenance of every fact. Step 1 builds it from the current crew pipeline after the prompt is written; it does not
// change the prompt. Later steps make the passes read and write it directly (step 2: portrait and durable source ids;
// step 5: the contribution graph). What step 1 cannot enforce yet is reported as a soft finding, never hidden.
import { createHash, randomUUID } from 'node:crypto';
import { naturalClass } from './scene-portrait.js';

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
// The author's sentences with their offsets (two words or more): every one must be covered by an author fact.
export function authorSentences(text) {
  const t = String(text ?? '');
  const out = [];
  const re = /[^.!?…\n]+[.!?…]*/gu;
  let m;
  while ((m = re.exec(t))) {
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const body = raw.trim();
    if ((body.match(/[\p{L}\p{N}]+/gu) || []).length >= 2) out.push({ start: m.index + lead, end: m.index + lead + body.length, text: body });
  }
  return out;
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
// Ids from the portrait already carry their namespace ("object:…", "light:…"); older ids get one.
const nsId = (id, ns) => (id == null ? null : String(id).includes(':') ? String(id) : `${ns}:${id}`);

export function buildContract({ requestId, typed, labels = [], roles = {}, analysis, director, plan, map, portrait = null, departments, prompt, look, panelLook, target, lightBook = null }) {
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
      contributes: r.contributes || [], excludes: r.excludes || [], observationIds: portrait ? portrait.sources.flatMap((ps) => (ps.seenIn || []).filter((v) => v.tag === String(r.tag).toLowerCase()).map((v) => `obs:${createHash('sha256').update(`${v.tag}|${ps.id}`).digest('hex').slice(0, 16)}`)) : (r.entityIds || []).filter((x) => entIds.has(x)).map((x) => nsId(x, 'object')),
      sourceCamera: r.view ? { position: r.view.from, lookDirection: r.view.lookAt || null, heightClass: null, confidence: null } : null,
      provenance: uiRole
        ? { kind: 'panel', sourceId: `ui-role:${r.tag}`, sourceRef: 'ui', sourceSpan: null, confidence: 1, locked: true, derivedFrom: [], pass: 'P0' }
        : { kind: 'reference_observation', sourceId: `ref-role:${r.tag}`, sourceRef: r.tag, sourceSpan: null, confidence: 0.8, locked: false, derivedFrom: [], pass: 'B' },
    };
  });
  const stableObjects = entities.filter((e) => e.kind !== 'person').map((e) => ({
    id: nsId(e.id, 'object'), name: e.name, aliases: e.aliases || [], kind: e.kind, placePosition: e.sceneCoord || null, anchor: e.anchor || null,
    anchors: [], surfaces: e.surfaceIds || [], referenceBoxes: e.refBox ? [{ tag: e.refTag, box: e.refBox }] : [], referenceTags: e.referenceTags || [],
    provenance: provenanceOf(e, { typed, idPrefix: 'object' }),
    // A place the director chose for a fixture nobody placed is recorded as the director's, not the fixture's source (x198).
    ...(e.placementId ? { placePositionBy: { kind: 'director', placementId: e.placementId, pass: 'B' } } : {}),
  }));
  const subjects = entities.filter((e) => e.kind === 'person').map((e) => ({
    id: nsId(e.id, 'subject'), kind: 'person', name: e.name, identityReferenceId: refId(e.refTag),
    appearanceFactIds: facts.filter((f) => f.block === 'subject').map((f) => f.id),
    placePosition: { supportObjectId: A.shot?.supportEntityId ? nsId(A.shot.supportEntityId, 'object') : null, relativeTo: [] },
    pose: null, gaze: null, actionBeats: [], provenance: provenanceOf(e, { typed, idPrefix: 'subject' }),
  }));
  // The camera looks at the person the shot is about and focuses on the shot's target — never simply the first person
  // (Codex x158: several people gave a valid but false contract).
  const idOf = (eid) => { const e = entities.find((x) => x.id === eid); return e ? nsId(e.id, e.kind === 'person' ? 'subject' : 'object') : null; };
  const lookEnt = entities.find((e) => e.id === A.shot?.camera?.lookAtEntityId && e.kind === 'person');
  const lookAt = lookEnt ? nsId(lookEnt.id, 'subject') : subjects.length === 1 ? subjects[0].id : null;
  const focusTarget = map?.debug?.target ? idOf(map.debug.target) : null;
  // Sources: from the portrait (spec step 2) with their place in this shot from the resolver; without a portrait (older
  // callers) from the analysis, visibility by name.
  const shotOf = map?.sourceShots || {};
  const coverage = plan?.sourceCoverage || {};
  const nameOf = new Map(entities.map((e) => [e.id, String(e.name || '').toLowerCase()]));
  const visible = new Map((map?.writerView?.visibleEmitters || []).map((v) => [String(v.name || '').toLowerCase(), v]));
  const placeOf = new Map((lightBook?.placements || []).map((pl) => [pl.sourceId, { placementId: pl.id, coord: pl.coord, frame: pl.frame, shown: pl.shown ?? null, kind: 'director', pass: 'B' }]));
  const sources = portrait ? portrait.sources.map((ps) => {
    const sh = shotOf[ps.id] || null;
    const obsOf = (v) => `obs:${createHash('sha256').update(`${v.tag}|${ps.id}`).digest('hex').slice(0, 16)}`;
    const obsId = ps.seenIn?.[0] ? obsOf(ps.seenIn[0]) : null;
    const identity = ps.stateAuthority === 'inferred-uncertain'
      ? { kind: 'default', sourceId: ps.id, sourceRef: null, sourceSpan: null, confidence: 0.4, locked: false, derivedFrom: [], pass: 'P1', inferred: true }
      : ps.seenIn?.length ? { kind: 'reference_observation', sourceId: ps.id, sourceRef: ps.seenIn[0].tag, observationId: obsId, sourceSpan: null, confidence: 0.85, locked: false, derivedFrom: [obsId], pass: 'P1' }
        : { kind: 'author', sourceId: ps.id, sourceRef: 'prompt', sourceSpan: ps.stateSpan || null, confidence: 1, locked: true, derivedFrom: [], pass: 'P1' };
    return {
      id: ps.id, kind: ps.kind, entityId: ps.objectId || null, groupId: ps.groupId || null, state: ps.state, stateAuthority: ps.stateAuthority,
      stateProvenance: ps.stateAuthority === 'author' ? { kind: 'author', sourceId: `${ps.id}#state`, sourceRef: 'prompt', sourceSpan: ps.stateSpan || null, confidence: 1, locked: true, derivedFrom: [], pass: 'P1' }
        : ps.stateAuthority === 'reference-observed' ? { kind: 'reference_observation', sourceId: `${ps.id}#state`, sourceRef: ps.seenIn?.[0]?.tag || null, observationId: obsId, sourceSpan: null, confidence: 0.85, locked: false, derivedFrom: obsId ? [obsId] : [], pass: 'P1' }
          : { kind: 'default', sourceId: `${ps.id}#state`, sourceRef: null, sourceSpan: null, confidence: 0.4, locked: false, derivedFrom: [], pass: 'P1', inferred: true },
      anchor: ps.anchor ? { relation: ps.anchor.relation, objectId: ps.anchor.objectId || null, words: ps.anchor.words } : null,
      placePosition: { basisId: 'place:b1', coord: ps.sceneCoord || null, coordMode: ps.coordMode },
      ...(placeOf.has(ps.id) ? { directorPlacement: placeOf.get(ps.id) } : {}),
      visibleInReference: (ps.seenIn || []).map((v) => ({ ...v, observationId: obsOf(v) })),
      physical: { colour: ps.colour || null, hardness: null, size: ps.size || null, spread: null, family: ps.family || null, apertureSize: ps.apertureSize || null, atlas: 'light-atlas/1' },
      renderPolicy: ps.renderPolicy,
      cut: ps.cut || null, shots: { 'shot:1': { visible: sh ? sh.visible : null, disposition: sh?.disposition || null, visibilityConfidence: sh ? 0.9 : null, visibilityBasis: sh?.visibilityBasis || null, frameRegion: sh?.frameRegion || null, depth: sh?.depthRelation || null, visibleAppearance: null, contributionIds: [], noReachReason: coverage[ps.id] ?? null } },
      provenance: identity,
    };
  }) : (A.scene?.emitters || []).map((m) => {
    const v = m.entityId ? visible.get(nameOf.get(m.entityId)) : null;
    return {
      id: nsId(m.id, 'light'), kind: m.kind, entityId: m.entityId ? nsId(m.entityId, 'object') : null, groupId: null,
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
    const results = (c.targetResults || []).map((t) => ({ targetEntityId: t.entityId ? nsId(t.entityId, entities.find((e) => e.id === t.entityId)?.kind === 'person' ? 'subject' : 'object') : null, targetSurfaceId: t.surfaceId || null, effect: t.effect }));
    if (c.kind === 'creative-unseen' && !c.emitterId) {
      // An invisible film light: its own record, never a fixture; bound to the source that motivates it, if any.
      const add = { id: `addition:${c.id}`, visibleFixture: false, motivationSourceId: c.motivationEmitterId ? nsId(c.motivationEmitterId, 'light') : null, direction: c.sceneDirection || null, hardness: c.hardness || null, colour: c.colour || null };
      cinematicAdditions.push(add);
      contributions.push({ id, sourceId: add.id, shotId: 'shot:1', kind: c.kind, role: c.role || null, path: (c.pathSurfaceIds || []).map((s) => ({ kind: 'via', surfaceId: s })), results, hardness: c.hardness || null, colour: c.colour || null,
        provenance: { kind: 'cinematic_addition', sourceId: id, sourceRef: 'C1', sourceSpan: null, confidence: 0.7, locked: false, derivedFrom: add.motivationSourceId ? [add.motivationSourceId] : [], pass: 'C1', motivation: add.motivationSourceId } });
      continue;
    }
    const src = c.emitterId || c.motivationEmitterId || null;
    contributions.push({ id, sourceId: src ? nsId(src, 'light') : null, shotId: 'shot:1', kind: c.kind, role: c.role || null, path: (c.pathSurfaceIds || []).map((s) => ({ kind: 'via', surfaceId: s })), results, hardness: c.hardness || null, colour: c.colour || null,
      provenance: { kind: 'computed', sourceId: id, sourceRef: 'C1', sourceSpan: null, confidence: 0.7, locked: false, derivedFrom: src ? [nsId(src, 'light')] : [], pass: 'C1' } });
  }
  // Only contributions that survive into the shot bind to their source (Codex x136); without the resolver's list, all.
  const retained = map?.retainedContributions ? new Set(map.retainedContributions.map((r) => `contribution:${r.id}`)) : null;
  for (const k of contributions) {
    k.retained = retained ? retained.has(k.id) : true;
    const s = sources.find((x) => x.id === k.sourceId);
    if (s && k.retained) s.shots['shot:1'].contributionIds.push(k.id);
  }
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
    place: { id: 'place:p1', basis: A.scene?.basis ? { id: 'place:b1', originObjectId: A.scene.basis.from ? nsId(A.scene.basis.from, 'object') : null, axisToObjectId: A.scene.basis.to ? nsId(A.scene.basis.to, 'object') : null, up: 'gravity' } : null,
      insideOutside: env.insideOutside || null, scaleClass: env.scale || null, timeOfDay: env.timeOfDay || null, materials: [], stableObjectIds: stableObjects.map((o) => o.id), uncertainties: [] },
    subjects,
    stableObjects,
    shots: [{ id: 'shot:1', time: { start: 0, end: target?.duration ?? null },
      camera: { placePosition: null, lookAtSubjectId: lookAt, shotSize: d.shot || null, height: null, angle: null, behaviour: null, movement: null, viewRelationToReference: null, focalMm: d.f ?? null, aperture: d.n ?? null },
      composition: null, depthPlanes: [], focus: { mode: map?.writerView?.focus?.mode || null, targetEntityId: focusTarget, targetSurfaceId: null, transitions: [] } }],
    // The light book of this shot (astra-light/1) by reference: its claims, protection and what it removed (stage B).
    lightBook: lightBook ? { schema: lightBook.schema, atlas: lightBook.atlas, fingerprint: lightBookFingerprint(lightBook),
      claimIds: (lightBook.claims || []).map((c) => c.id), protection: lightBook.protection || null, removed: (lightBook.removed || []).length, pathIds: (lightBook.paths || []).map((p) => p.id) } : null,
    lightInventory: { sources, groups: (portrait?.groups || []).map((g) => ({ id: g.id, memberIds: g.memberIds, renderAsOnePhrase: g.renderAsOnePhrase })), cinematicAdditions, contributions, portraitFingerprint: portrait?.fingerprint || null, authorExclusive: portrait?.exclusive || null },
    atlas: { featureVector: null, candidates: [], selectedTechniqueIds: [], archetypes: director?.archetypes || [], selectionVersion: 'crew/3.2-words' },
    engine: { registryVersion: null, lookFingerprint, panelFingerprint: panelLook ? sha256(JSON.stringify(panelLook)) : null, panelSettings: panelLook || null, settings: look || null, phrases: [], suppressed: [], note: 'Step 1: engine phrases are still added at send time (look.js); they move before writing in step 4.' },
    departments: departments || {},
    assembly: { writerDraft: null, reviewedPrompt: reviewed, providerPrompt: null, authorFactCoverage: {}, sourceMentionPlan: {}, enginePhraseCoverage: {}, promptHash: sha256(reviewed), reviewedLookFingerprint: lookFingerprint, providerBytesHash: null },
    status: { state: 'validated', pass: 'F', departmentStates: Object.fromEntries(Object.entries(departments || {}).map(([k, v]) => [k, v?.state || null])), errors: [], warnings: [], userMessage: null },
  };
}

// --- Validate (spec 07-checks.md §2–4 and what step 1 can check of §5) -----------------------------------------------
// Returns { hard: [], soft: [] } with record ids in every message. Soft findings name what a later step enforces.
// The light book's identity: everything it decided (paths, claims, conflicts, protection, pressure, removals, checks).
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
export const lightBookFingerprint = (b) => sha256(JSON.stringify(canon({ schema: b.schema, atlas: b.atlas, owners: b.owners || null, paths: b.paths, claims: b.claims, conflicts: b.conflicts || [], protection: b.protection || null, pressure: b.pressure || null, proposals: b.proposals || null, acceptedC1: b.acceptedC1 || null, writerCoverage: b.writerCoverage || null, ...(b.placements?.length ? { placements: b.placements } : {}), removed: b.removed || [], checks: b.checks || null })));

export function validateContract(c, { portrait = null, lightBook = undefined, kb = false } = {}) {
  const hard = [];
  const soft = [];
  if (!c || typeof c !== 'object') return { hard: ['contract: missing'], soft };
  if (c.schema !== SCHEMA) hard.push(`contract: schema is ${c.schema}, expected ${SCHEMA}`);
  // Stage B: a run with a scene portrait has its light book, referenced by its fingerprint (Codex x161 #4).
  if (portrait && !c.lightBook) hard.push('contract: the light book reference is missing');
  if (c.lightBook && (c.lightBook.schema !== 'astra-light/1' || !/^sha256:[0-9a-f]{64}$/.test(c.lightBook.fingerprint || '') || !Array.isArray(c.lightBook.claimIds))) hard.push('contract: the light book reference is malformed');
  if (c.lightBook && lightBook) {
    if (c.lightBook.fingerprint !== lightBookFingerprint(lightBook)) hard.push('contract: the light book fingerprint does not match the book');
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (!same(c.lightBook.claimIds, (lightBook.claims || []).map((x) => x.id)) || !same(c.lightBook.pathIds, (lightBook.paths || []).map((x) => x.id)) || !same(c.lightBook.protection, lightBook.protection || null) || c.lightBook.removed !== (lightBook.removed || []).length) hard.push('contract: the light book reference differs from the book');
  }
  const SHAPE = {
    '': ['schema', 'requestId', 'target', 'author', 'references', 'place', 'subjects', 'stableObjects', 'shots', 'lightInventory', 'atlas', 'engine', 'departments', 'assembly', 'status'],
    author: ['originalText', 'facts', 'verbatimSpans', 'explicitNegatives', 'unresolvedConflicts'],
    place: ['id', 'basis', 'insideOutside', 'scaleClass', 'materials', 'stableObjectIds', 'uncertainties'],
    lightInventory: ['sources', 'groups', 'cinematicAdditions', 'contributions', 'authorExclusive'],
    atlas: ['featureVector', 'candidates', 'selectedTechniqueIds', 'selectionVersion'],
    engine: ['registryVersion', 'lookFingerprint', 'panelFingerprint', 'settings', 'phrases', 'suppressed'],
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
  // Completeness (G22): every author sentence overlaps a fact taken from the prompt itself; a label fact's offsets are
  // in its label and never count (Codex x141).
  const fromPrompt = (c.author?.facts || []).filter((f) => f.provenance?.sourceRef === 'prompt').flatMap((f) => f.spans || []);
  for (const sn of authorSentences(text)) if (!fromPrompt.some((sp) => sp && sp.start < sn.end && sp.end > sn.start)) hard.push(`author: a sentence has no author fact (${sn.text.slice(0, 60)})`);
  for (const r of c.references || []) { unique(r.id, 'reference'); prov(r, r.id || 'reference'); if (!/^@/.test(String(r.tag || ''))) hard.push(`${r.id}: reference without a tag`); }
  for (const o of c.stableObjects || []) { unique(o.id, 'object'); prov(o, o.id || 'object'); }
  for (const s of c.subjects || []) { unique(s.id, 'subject'); prov(s, s.id || 'subject'); }
  const additions = new Set((c.lightInventory?.cinematicAdditions || []).map((a) => a.id));
  for (const a of c.lightInventory?.cinematicAdditions || []) { unique(a.id, 'addition'); if (a.visibleFixture !== false) hard.push(`${a.id}: a cinematic addition must not be a visible fixture`); }
  const sourceIds = new Set();
  // With the step-2 portrait the inventory rules are hard (spec 07 §5): known visibility, a frame region for what is in
  // the frame, an observation for what a picture shows, and an account of every active source.
  const step2 = Boolean(c.lightInventory?.portraitFingerprint);
  const groups = new Map((c.lightInventory?.groups || []).map((g) => [g.id, g]));
  for (const s of c.lightInventory?.sources || []) {
    unique(s.id, 'light'); sourceIds.add(s.id); prov(s, s.id || 'light');
    const states = step2 ? ['on', 'off', 'uncertain'] : ['on', 'off'];
    if (!states.includes(s.state)) hard.push(`${s.id}: unresolved state`);
    if (s.state === 'uncertain' && s.renderPolicy !== 'result-only') hard.push(`${s.id}: an uncertain source must be result-only`);
    if (s.renderPolicy === 'result-only' && (s.entityId || s.shots?.['shot:1']?.visible)) hard.push(`${s.id}: a result-only source cannot be a visible fixture`);
    if (step2 && s.renderPolicy !== 'result-only' && !naturalClass(s.kind) && !s.entityId) hard.push(`${s.id}: a known source without its object`);
    const sh = s.shots?.['shot:1'] || {};
    const lit = (sh.contributionIds || []).length;
    if (s.state === 'off' && lit) hard.push(`${s.id}: a source that is off lights something`);
    if (step2 && s.state === 'off' && !s.cut && (sh.noReachReason ?? s.noReachReason) !== 'off') hard.push(`${s.id}: a source that is off needs the reason "off"`);
    const pushIf = (cond, msg) => { if (cond) (step2 ? hard : soft).push(msg); };
    pushIf(s.state === 'on' && !lit && !sh.noReachReason && !s.noReachReason, `${s.id}: an active source with no contribution and no reason`);
    // An uncertain source is accounted for after resolution too: its own retained light, a retained added light it
    // motivates, or a specific reason (Codex x141) — a motivation dropped while placing the shot does not count.
    const motivates = (c.lightInventory?.contributions || []).some((k) => k.retained === true && k.provenance?.motivation === s.id);
    if (step2 && s.state === 'uncertain' && !lit && !motivates && !sh.noReachReason && !s.noReachReason) hard.push(`${s.id}: an uncertain source with no retained light, no retained added light it motivates and no reason`);
    pushIf(sh.visible == null, `${s.id}: visibility in this shot unknown`);
    if (sh.visible === true && !sh.frameRegion) (step2 ? hard : soft).push(`${s.id}: in the frame without a frame region`);
    if (step2 && s.provenance?.kind === 'reference_observation' && (!s.provenance.sourceRef || !s.provenance.observationId)) hard.push(`${s.id}: a reference observation without its tag and observation id`);
    if (s.groupId && !(groups.get(s.groupId)?.memberIds || []).includes(s.id)) hard.push(`${s.id}: its group ${s.groupId} does not list it`);
  }
  for (const g of groups.values()) for (const m of g.memberIds || []) if (!sourceIds.has(m)) hard.push(`${g.id}: member ${m} is not a source`);
  // "Only light": the quote is the author's exact text; every other known source carries the author's no-reach reason.
  const ex = c.lightInventory?.authorExclusive;
  if (ex) {
    if (!ex.span || String(c.author?.originalText ?? '').slice(ex.span.start, ex.span.end) !== ex.quote) hard.push('lightInventory: the "only light" quote is not the author\'s exact text');
    for (const s of c.lightInventory?.sources || []) {
      if ((ex.sourceIds || []).includes(s.id)) continue;
      if (s.state === 'on' && !(s.shots?.['shot:1']?.noReachReason || '').includes(ex.quote)) hard.push(`${s.id}: kept out by the author but without the author's reason`);
      if ((s.shots?.['shot:1']?.contributionIds || []).length) hard.push(`${s.id}: kept out by the author but lights something`);
    }
    for (const id of ex.sourceIds || []) if (!sourceIds.has(id)) hard.push(`lightInventory: the "only light" source ${id} is not in the inventory`);
  }
  // The inventory is the portrait's, unchanged (ids, fixtures, groups, states, authority, anchors).
  if (portrait) {
    const core = (x) => JSON.stringify({ id: x.id, obj: x.objectId ?? x.entityId ?? null, g: x.groupId ?? null, st: x.state, au: x.stateAuthority, an: x.anchor ? [x.anchor.relation ?? null, x.anchor.objectId ?? null, x.anchor.words ?? null] : null });
    const a = portrait.sources.map(core).sort();
    const b = (c.lightInventory?.sources || []).map(core).sort();
    if (JSON.stringify(a) !== JSON.stringify(b)) hard.push('lightInventory: the sources differ from the scene portrait');
    if (c.lightInventory?.portraitFingerprint !== portrait.fingerprint) hard.push('lightInventory: portrait fingerprint mismatch');
  }
  const objIds = new Set([...(c.stableObjects || []), ...(c.subjects || [])].map((o) => o.id));
  // Foreign keys of the light graph (Codex x140): every bound contribution exists and survived into the shot; every
  // target is a thing of the scene; the full physical core equals the portrait's.
  const contribById = new Map((c.lightInventory?.contributions || []).map((k) => [k.id, k]));
  for (const s of c.lightInventory?.sources || []) for (const k of s.shots?.['shot:1']?.contributionIds || []) {
    const kk = contribById.get(k);
    if (!kk) hard.push(`${s.id}: bound to unknown contribution ${k}`);
    else if (kk.retained !== true) hard.push(`${s.id}: bound to ${k}, which did not survive into the shot`);
  }
  if (step2) for (const k of c.lightInventory?.contributions || []) for (const r of k.results || []) if (r.targetEntityId && !objIds.has(r.targetEntityId)) hard.push(`${k.id}: target ${r.targetEntityId} is not a thing of the scene`);
  if (portrait) {
    const full = (x) => JSON.stringify([x.id, x.placePosition?.coord ?? x.sceneCoord ?? null, x.placePosition?.coordMode ?? x.coordMode ?? null, x.physical ? [x.physical.colour, x.physical.hardness, x.physical.size, x.physical.family ?? null, x.physical.apertureSize ?? null] : [x.colour ?? null, x.hardness ?? null, x.size ?? null, x.family ?? null, x.apertureSize ?? null], x.renderPolicy, (x.visibleInReference || x.seenIn || []).map((v) => [v.tag, v.refBox, v.observedState])]);
    const a = portrait.sources.map(full).sort(); const b = (c.lightInventory?.sources || []).map(full).sort();
    if (JSON.stringify(a) !== JSON.stringify(b)) hard.push('lightInventory: the physical sources differ from the scene portrait');
  }
  for (const s of c.lightInventory?.sources || []) if (step2 && s.entityId && !objIds.has(s.entityId)) hard.push(`${s.id}: its fixture ${s.entityId} is not an object of the scene`);
  for (const k of c.lightInventory?.contributions || []) {
    unique(k.id, 'contribution'); prov(k, k.id || 'contribution');
    if (typeof k.retained !== 'boolean') hard.push(`${k.id}: retained is not recorded`);
    if (k.sourceId && !sourceIds.has(k.sourceId) && !additions.has(k.sourceId)) hard.push(`${k.id}: source ${k.sourceId} is not in the inventory`);
    if (!k.sourceId) soft.push(`${k.id}: a light result without a source (hard from step 5)`);
  }
  for (const [name, d] of Object.entries(c.departments || {})) {
    if (!DEPARTMENT_STATES.includes(d?.state)) hard.push(`department ${name}: unknown state ${d?.state}`);
    else if (BAD_DEPARTMENT.has(d.state)) hard.push(`department ${name}: ${d.state}`);
  }
  const reserved = /\b(?:light|light-group|object|subject|obs|contribution|addition):[a-f0-9]{6,}/.exec(String(c.assembly?.reviewedPrompt || ''));
  if (reserved) hard.push(`assembly: internal id ${reserved[0]} in the prompt`);
  if (!c.assembly?.reviewedPrompt) hard.push('assembly: no reviewed prompt');
  else if (c.assembly.promptHash !== sha256(c.assembly.reviewedPrompt)) hard.push('assembly: prompt hash does not match the prompt');
  // KB mode (11.12): a light department's judgement (a reason not given, an uncertain source left unused) is a doubt the
  // writer weighed, not a broken contract; integrity, author facts, off sources that light and ids stay hard.
  if (kb) { const JUDGEMENT = /needs the reason "off"|an active source with no contribution and no reason|an uncertain source with no retained light|kept out by the author but without the author's reason|which did not survive into the shot/; for (const p of hard.filter((x) => JUDGEMENT.test(x))) soft.push(p); return { hard: hard.filter((x) => !JUDGEMENT.test(x)), soft }; }
  return { hard, soft };
}
