// P1 — the scene portrait (spec step 2; research/director-spec/spec/02-astra-passes.md §3, 01-data-model.md §5–8;
// Codex x135). One multimodal pass before the director: the whole known place and every known light source — author
// asserted, seen in a reference picture (also when off or outside the later shot), or inferred and kept uncertain. It
// proposes no shot. The server gives every record a durable id from its evidence (never the model's own ids), so the
// same text and pictures give the same ids, and the director, the light department, the writer view and the contract
// all speak about the same sources.
import { createHash } from 'node:crypto';
import { locateSpan } from './astra-contract.js';
import { ShotMapError, BEARINGS, RADII, ELEVATIONS } from './shot-map.js';

export const PORTRAIT_VERSION = 'scene-portrait/1';
const OBJECT_KINDS = ['person', 'animal', 'product', 'prop', 'architecture', 'landscape', 'light-fixture', 'surface'];
const EVIDENCE = ['author', 'reference', 'inferred'];
const STATES = ['on', 'off', 'uncertain'];
const SIZES = ['point', 'small', 'area', 'extended'];

const str = (x, n = 120) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const pick = (x, list, d = null) => (list.includes(x) ? x : d);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const box = (b) => (Array.isArray(b) && b.length === 4 && b.every((v) => num(v) != null && v >= 0 && v <= 1) && b[2] > b[0] && b[3] > b[1] ? b.map(Number) : null);
const coord = (c) => (c && typeof c === 'object' ? { bearing: pick(c.bearing, BEARINGS, null), radius: pick(c.radius, RADII, null), elevation: pick(c.elevation, ELEVATIONS, 'level') } : null);
const tagOf = (t) => { const s = String(t || '').trim(); return /^@[a-z][a-z0-9_]*$/i.test(s) ? s.toLowerCase() : null; };
const kindKey = (k) => String(k || '').toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().replace(/\s+/g, ' ').replace(/(?:ies)$/, 'y').replace(/(?<!s)s$/, '');

// Stable JSON (sorted keys) → short hash: the durable id.
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
export const stableId = (ns, key) => `${ns}:${createHash('sha256').update(`astra-portrait-id/1\0${stable(key)}`).digest('hex').slice(0, 10)}`;

// Left-to-right, top-to-bottom order of boxes (small box noise never changes ids unless two items cross).
const centre = (b) => (b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) * (b[3] - b[1])] : [9, 9, 0]);
function ranks(items, groupKey, boxOf) {
  const groups = new Map();
  for (const it of items) { const k = groupKey(it); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  const out = new Map();
  for (const list of groups.values()) {
    list.sort((a, b) => { const p = centre(boxOf(a)); const q = centre(boxOf(b)); return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || String(a.coordKey).localeCompare(String(b.coordKey)); });
    list.forEach((it, i) => out.set(it, i + 1));
  }
  return out;
}

// The author's words for a record: an exact span of the typed text, or the record is refused (the pass is asked again).
function authorSpan(typed, quote, where) {
  const loc = quote ? locateSpan(typed, quote) : null;
  if (!loc) throw new ShotMapError(`portrait: ${where} is marked as the author's, but "${str(quote, 60)}" is not copied exactly from the author's text`);
  return { start: loc.start, end: loc.end };
}

// --- Normalize + durable ids ------------------------------------------------------------------------------------------
export function normalizePortrait(raw, { typed = '', tags = [] } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ShotMapError('portrait: not an object');
  const known = new Set((tags || []).map((t) => tagOf(`@${String(t?.tag || t).replace(/^@/, '')}`)).filter(Boolean));
  const tagOk = (t) => { const x = tagOf(t); return x && (!known.size || known.has(x)) ? x : null; };
  const seenLocal = new Set();
  const local = (id, what) => { const s = str(id, 40); if (!s) throw new ShotMapError(`portrait: ${what} without localId`); if (seenLocal.has(s)) throw new ShotMapError(`portrait: duplicate localId ${s}`); seenLocal.add(s); return s; };
  const place = raw.place && typeof raw.place === 'object' ? raw.place : {};
  const objectsRaw = (Array.isArray(raw.objects) ? raw.objects : []).slice(0, 60);
  const sourcesRaw = (Array.isArray(raw.sources) ? raw.sources : []).slice(0, 40);
  if (!objectsRaw.length) throw new ShotMapError('portrait: no objects');
  // Objects.
  const objects = objectsRaw.map((o) => {
    const localId = local(o?.localId, 'object');
    const evidence = pick(o?.evidence, EVIDENCE, 'inferred');
    const refTag = tagOk(o?.refTag);
    if (evidence === 'reference' && !refTag) throw new ShotMapError(`portrait: object ${localId} is a reference observation without a valid reference tag`);
    const rec = { localId, kind: pick(o?.kind, OBJECT_KINDS, 'prop'), name: str(o?.name, 60) || localId, aliases: (Array.isArray(o?.aliases) ? o.aliases : []).map((a) => str(a, 60)).filter(Boolean).slice(0, 4),
      sceneCoord: coord(o?.sceneCoord), anchor: o?.anchor && typeof o.anchor === 'object' ? { relation: str(o.anchor.relation, 30) || null, objectLocalId: str(o.anchor.objectLocalId, 40) || null, words: str(o.anchor.words, 80) || null } : null,
      evidence, refTag, refBox: box(o?.refBox), authorQuote: str(o?.authorQuote, 200) || null, surfaces: (Array.isArray(o?.surfaces) ? o.surfaces : []).map((s) => str(s, 30)).filter(Boolean).slice(0, 8) };
    if (evidence === 'author') rec.span = authorSpan(typed, rec.authorQuote, `object ${localId}`);
    rec.coordKey = rec.sceneCoord ? `${rec.sceneCoord.bearing}|${rec.sceneCoord.radius}|${rec.sceneCoord.elevation}` : '';
    return rec;
  });
  // Object ids: author → its exact span; reference → tag + kind + left-to-right rank; inferred → kind + coordinate + rank.
  const refRank = ranks(objects.filter((o) => o.evidence === 'reference'), (o) => `${o.refTag}|${kindKey(o.kind)}|${kindKey(o.name)}`, (o) => o.refBox);
  const infRank = ranks(objects.filter((o) => o.evidence === 'inferred'), (o) => `${kindKey(o.kind)}|${kindKey(o.name)}|${o.coordKey}`, (o) => o.refBox);
  const objId = new Map();
  for (const o of objects) {
    const ns = o.kind === 'person' ? 'subject' : 'object';
    const key = o.evidence === 'author' ? { e: 'author', span: o.span, kind: o.kind === 'person' ? 'person' : 'thing' }
      : o.evidence === 'reference' ? { e: 'reference', tag: o.refTag, kind: kindKey(o.kind), name: kindKey(o.name), rank: refRank.get(o) }
        : { e: 'inferred', kind: kindKey(o.kind), name: kindKey(o.name), coord: o.coordKey, rank: infRank.get(o) };
    o.id = stableId(ns, key);
    objId.set(o.localId, o.id);
  }
  const ids = new Set();
  for (const o of objects) { if (ids.has(o.id)) throw new ShotMapError(`portrait: two objects have the same identity (${o.name})`); ids.add(o.id); }
  for (const o of objects) if (o.anchor?.objectLocalId) { o.anchor.objectId = objId.get(o.anchor.objectLocalId) || null; if (!o.anchor.objectId) throw new ShotMapError(`portrait: object ${o.localId} is anchored to an unknown object ${o.anchor.objectLocalId}`); }
  // Sources.
  const sources = sourcesRaw.map((s) => {
    const localId = local(s?.localId, 'source');
    const objectLocalId = str(s?.objectLocalId, 40) || null;
    const objectId = objectLocalId ? objId.get(objectLocalId) : null;
    if (objectLocalId && !objectId) throw new ShotMapError(`portrait: source ${localId} points to an unknown object ${objectLocalId}`);
    let evidence = pick(s?.stateEvidence, EVIDENCE, 'inferred');
    let state = pick(s?.state, STATES, 'uncertain');
    const seenIn = (Array.isArray(s?.seenIn) ? s.seenIn : []).map((v) => ({ tag: tagOk(v?.tag), refBox: box(v?.refBox), observedState: pick(v?.observedState, ['on', 'off'], null) })).filter((v) => v.tag).slice(0, 6);
    const rec = { localId, kind: str(s?.kind, 40) || 'light', objectId, objectLocalId, coordMode: s?.coordMode === 'incoming-direction' ? 'incoming-direction' : 'position', sceneCoord: coord(s?.sceneCoord),
      anchor: s?.anchor && typeof s.anchor === 'object' ? { relation: str(s.anchor.relation, 30) || null, objectLocalId: str(s.anchor.objectLocalId, 40) || null, words: str(s.anchor.words, 80) || null } : null,
      seenIn, colour: str(s?.colour, 40) || null, hardness: pick(s?.hardness, ['hard', 'soft', 'mixed'], null), size: pick(s?.size, SIZES, 'small'), groupLocalId: str(s?.groupLocalId, 40) || null, authorQuote: str(s?.authorQuote, 200) || null };
    if (rec.anchor?.objectLocalId) { rec.anchor.objectId = objId.get(rec.anchor.objectLocalId) || null; if (!rec.anchor.objectId) throw new ShotMapError(`portrait: source ${localId} is anchored to an unknown object`); }
    if (evidence === 'author') rec.stateSpan = authorSpan(typed, rec.authorQuote, `source ${localId}`);
    if (evidence === 'reference' && !seenIn.some((v) => v.observedState)) throw new ShotMapError(`portrait: source ${localId} has a reference-observed state but no reference sighting with that state`);
    // An inferred source stays uncertain and result-only: never a fixture, never seen in a picture.
    if (evidence === 'inferred') { state = 'uncertain'; rec.seenIn = []; rec.objectId = null; }
    if (state === 'uncertain' && evidence !== 'inferred') evidence = 'inferred';
    rec.state = state;
    rec.stateAuthority = evidence === 'author' ? 'author' : evidence === 'reference' ? 'reference-observed' : 'inferred-uncertain';
    rec.renderPolicy = evidence === 'inferred' ? 'result-only' : 'source-and-results';
    rec.refTag = rec.seenIn[0]?.tag || null;
    rec.refBox = rec.seenIn[0]?.refBox || null;
    rec.coordKey = rec.sceneCoord ? `${rec.sceneCoord.bearing}|${rec.sceneCoord.elevation}` : '';
    return rec;
  });
  // The same physical source twice (same kind, fixture and sighting) is a duplicate, not two sources.
  const physical = new Set();
  for (const s of sources) { const k = `${kindKey(s.kind)}|${s.objectId || ''}|${s.refTag || ''}|${JSON.stringify(s.refBox)}|${s.objectId || s.refTag ? '' : s.coordKey}`; if (physical.has(k)) throw new ShotMapError(`portrait: duplicate source ${s.localId} (${s.kind})`); physical.add(k); }
  const srcRank = ranks(sources, (s) => `${kindKey(s.kind)}|${s.objectId || ''}|${s.refTag || ''}|${s.objectId || s.refTag ? '' : s.coordKey}`, (s) => s.refBox);
  for (const s of sources) {
    // State is not part of the identity: switching a lamp off keeps its id.
    s.id = stableId('light', { kind: kindKey(s.kind), object: s.objectId, tag: s.refTag, direction: s.objectId || s.refTag ? null : s.coordKey, rank: srcRank.get(s) });
  }
  const sids = new Set();
  for (const s of sources) { if (sids.has(s.id)) throw new ShotMapError(`portrait: two light sources have the same identity (${s.kind})`); sids.add(s.id); }
  // Groups keep every member (rendering as one phrase never merges sources).
  const groupsRaw = (Array.isArray(raw.groups) ? raw.groups : []).slice(0, 12);
  const srcId = new Map(sources.map((s) => [s.localId, s.id]));
  const groups = groupsRaw.map((g) => {
    const members = [...new Set((Array.isArray(g?.members) ? g.members : []).map((m) => srcId.get(str(m, 40))))];
    if (members.some((m) => !m)) throw new ShotMapError(`portrait: group ${str(g?.localId, 40)} has an unknown member`);
    if (members.length < 2) return null;
    const sorted = [...members].sort();
    return { localId: str(g?.localId, 40) || null, id: stableId('light-group', sorted), memberIds: sorted, renderAsOnePhrase: g?.renderAsOnePhrase !== false };
  }).filter(Boolean);
  for (const s of sources) {
    const g = groups.find((x) => x.memberIds.includes(s.id));
    s.groupId = g ? g.id : null;
  }
  const portrait = {
    version: PORTRAIT_VERSION,
    place: { insideOutside: pick(place.insideOutside, ['interior', 'exterior', 'mixed'], null), scale: str(place.scale, 30) || null,
      basis: place.basis && typeof place.basis === 'object' ? { fromObjectId: objId.get(str(place.basis.fromObjectLocalId, 40)) || null, toObjectId: objId.get(str(place.basis.toObjectLocalId, 40)) || null, confidence: num(place.basis.confidence) } : null },
    objects: objects.map(({ coordKey, ...o }) => o),
    references: (Array.isArray(raw.references) ? raw.references : []).map((r) => ({ tag: tagOk(r?.tag), viewFrom: coord(r?.viewFrom), viewLookAt: pick(r?.viewLookAt, BEARINGS, null), confidence: num(r?.confidence) })).filter((r) => r.tag),
    sources: sources.map(({ coordKey, ...s }) => s),
    groups,
    uncertainties: (Array.isArray(raw.uncertainties) ? raw.uncertainties : []).map((u) => str(u, 160)).filter(Boolean).slice(0, 12),
  };
  portrait.fingerprint = portraitFingerprint(portrait);
  return portrait;
}

// The part of a source no later pass may change.
export const sourceCore = (s) => ({ id: s.id, kind: s.kind, objectId: s.objectId ?? s.entityId?.replace?.(/^object:|^subject:/, '') ?? null, groupId: s.groupId ?? null, state: s.state, stateAuthority: s.stateAuthority, anchor: s.anchor ? { relation: s.anchor.relation ?? null, objectId: s.anchor.objectId ?? null, words: s.anchor.words ?? null } : null });
export function portraitFingerprint(p) {
  const core = (p.sources || []).map((s) => ({ ...sourceCore(s), sceneCoord: s.sceneCoord, physical: [s.colour, s.hardness, s.size], seenIn: s.seenIn, renderPolicy: s.renderPolicy })).sort((a, b) => a.id.localeCompare(b.id));
  return `sha256:${createHash('sha256').update(stable({ core, groups: (p.groups || []).map((g) => g.id).sort() })).digest('hex')}`;
}
// Structure only (no names): the same place features with another place noun give the same signature.
export const sourceTopologySignature = (p) => stable((p.sources || []).map((s) => [kindKey(s.kind), s.stateAuthority, s.state, Boolean(s.objectId), s.groupId ? 1 : 0, s.renderPolicy]).sort());

// Every id and local key the prompt must never contain.
// Local keys count only when they cannot be ordinary words ("s12", "src_2"; never "lamp").
export const internalTokens = (p) => [...new Set([
  ...[...(p.objects || []), ...(p.sources || []), ...(p.groups || [])].map((x) => x.id),
  ...[...(p.objects || []), ...(p.sources || []), ...(p.groups || [])].map((x) => x.localId).filter((x) => x && String(x).length >= 3 && /[0-9_]/.test(x) && /[a-z]/i.test(x)),
].filter(Boolean))];

// --- Projection into the analysis the director and resolver already read --------------------------------------------
// Objects become scene entities (their durable ids); known sources become emitters. An inferred, uncertain source is an
// emitter with no entity (result-only): the guard, the visible-source list and the writer never name it as a fixture.
export function portraitScene(p) {
  const srcLabel = (ev) => (ev === 'author' ? 'user-text' : ev === 'reference' ? 'reference-observation' : 'astra-inference');
  const entities = p.objects.map((o) => ({
    id: o.id, kind: o.kind, names: [o.name, ...o.aliases], sceneCoord: o.sceneCoord || undefined, surfaceIds: o.surfaces, referenceTags: o.refTag ? [o.refTag] : [],
    refTag: o.refTag, refBox: o.refBox, anchor: o.anchor?.words || null, source: srcLabel(o.evidence),
  }));
  const emitters = p.sources.map((s) => ({
    id: s.id, entityId: s.renderPolicy === 'result-only' ? null : s.objectId, kind: s.kind, coordMode: s.coordMode, sceneCoord: s.sceneCoord || undefined,
    state: s.state === 'off' ? 'off' : 'on', colour: s.colour, hardness: s.hardness, size: s.size, anchor: s.anchor?.words || null,
    source: s.stateAuthority === 'author' ? 'user-text' : s.stateAuthority === 'reference-observed' ? 'reference-observation' : 'astra-inference',
  }));
  return { entities, emitters };
}

// Puts the portrait into the director's raw answer before it is normalized: portrait entities replace the director's
// own records with the same id, its other entities (things the author names in the shot that are not place or light)
// stay, and the emitters are exactly the portrait's sources — the director cannot add, drop or re-anchor a source.
export function applyPortrait(rawAnalysis, p) {
  if (!rawAnalysis || typeof rawAnalysis !== 'object') return rawAnalysis;
  const { entities, emitters } = portraitScene(p);
  const scene = rawAnalysis.scene && typeof rawAnalysis.scene === 'object' ? rawAnalysis.scene : (rawAnalysis.scene = {});
  const pid = new Set(entities.map((e) => e.id));
  const fixtureIds = new Set(p.sources.map((s) => s.objectId).filter(Boolean));
  const own = (Array.isArray(scene.entities) ? scene.entities : []).filter((e) => e && !pid.has(String(e.id)) && e.kind !== 'light-fixture' && !fixtureIds.has(String(e.id)));
  scene.entities = [...entities, ...own];
  scene.emitters = emitters;
  if (p.place?.basis?.fromObjectId && p.place.basis.toObjectId) scene.basis = { axis: { fromAnchorId: p.place.basis.fromObjectId, toAnchorId: p.place.basis.toObjectId, confidence: p.place.basis.confidence } };
  return rawAnalysis;
}

// The compact portrait the director reads (ids, names, positions, sources; no local ids).
export const portraitForDirector = (p) => ({
  place: p.place,
  objects: p.objects.map((o) => ({ id: o.id, kind: o.kind, name: o.name, sceneCoord: o.sceneCoord, anchor: o.anchor ? { relation: o.anchor.relation, objectId: o.anchor.objectId, words: o.anchor.words } : null, evidence: o.evidence, refTag: o.refTag })),
  sources: p.sources.map((s) => ({ id: s.id, kind: s.kind, objectId: s.objectId, state: s.state, stateAuthority: s.stateAuthority, anchor: s.anchor ? { relation: s.anchor.relation, objectId: s.anchor.objectId, words: s.anchor.words } : null, sceneCoord: s.sceneCoord, renderPolicy: s.renderPolicy, groupId: s.groupId })),
  groups: p.groups.map((g) => ({ id: g.id, memberIds: g.memberIds })),
});

// The light department's account of every source (spec step 2): a source that is on lights something in this plan or
// has a reason why its light does not reach the shot; a source that is off lights nothing; ids must be the portrait's.
// Throws ShotMapError (the department is asked once more, then fails). Returns { [sourceId]: noReachReason|null }.
export function checkCoverage(rawPlan, plan, portrait) {
  if (!portrait) return {};
  const ids = new Set(portrait.sources.map((s) => s.id));
  const problems = [];
  for (const c of Array.isArray(rawPlan?.contributions) ? rawPlan.contributions : []) {
    for (const k of ['emitterId', 'motivationEmitterId']) { const v = c?.[k]; if (v && !ids.has(String(v))) problems.push(`${k} "${str(String(v), 40)}" is not a source id of sourceGraph`); }
  }
  const cov = new Map();
  for (const e of Array.isArray(rawPlan?.sourceCoverage) ? rawPlan.sourceCoverage : []) {
    const id = String(e?.emitterId || '');
    if (!ids.has(id)) { problems.push(`sourceCoverage names "${str(id, 40)}", not a source id`); continue; }
    if (cov.has(id)) problems.push(`sourceCoverage lists ${id} twice`);
    cov.set(id, str(e?.noReachReason, 160) || null);
  }
  const used = new Set((plan?.contributions || []).map((c) => c.emitterId).filter(Boolean));
  for (const s of portrait.sources) {
    if (!cov.has(s.id)) { problems.push(`sourceCoverage is missing ${s.id} (${s.kind})`); continue; }
    if (s.state === 'off' && used.has(s.id)) problems.push(`${s.id} (${s.kind}) is off but lights something`);
    if (s.state === 'on' && !used.has(s.id) && !cov.get(s.id)) problems.push(`${s.id} (${s.kind}) is on: give it a contribution or a specific noReachReason`);
  }
  if (problems.length) throw new ShotMapError(`light plan: ${problems.slice(0, 4).join('; ')}`);
  return Object.fromEntries([...cov]);
}
