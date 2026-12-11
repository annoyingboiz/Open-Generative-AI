// astra-light/1 — the light book of one shot (stage B, Denis 9.12; Codex x153, x158; Claude x153, x159).
//
// Kept beside the scene contract (astra-scene/5), never inside it. It holds:
//   paths      — every way a source's light can reach this shot, with its edge class at the subject, computed by code from
//                the source's emitting family (light-atlas/1) and the coarse geometry; never a fixture-wide "hardness";
//   claims     — protected exposure/readability claims (the tested night plan) that later passes cannot weaken;
//   owners     — which pass may say what about light;
//   pressures  — statements that push a protected target the wrong way, summed per target (accumulation).
// Edge classes: crisp | defined | broad | shadowless | unresolved. "unresolved" writes no hardness word.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenePos } from './shot-map.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ATLAS = JSON.parse(fs.readFileSync(path.join(HERE, 'crew', 'light-atlas-v1.json'), 'utf8'));
export const LIGHT_SCHEMA = 'astra-light/1';
export const FAMILIES = Object.keys(ATLAS.families);
export const EDGES = ['crisp', 'defined', 'broad', 'shadowless', 'unresolved'];

// Who may say what about light (one owner per kind of statement).
export const OWNERS = {
  observation: 'P1',            // sources, their family, state, place; materials of surfaces
  intent: 'B',                  // what the shot wants (face over background, modelling), never light prose
  medium: 'C3',                 // the air
  lightResult: 'C1',            // every light result on a target: side, edge, bounce, rim, background value
  finish: 'C4',                 // curve, finish, colour words of existing surfaces — no brightness or readability
  opticalReadability: 'D',      // focus: what is sharp or unreadable by depth of field
  protected: 'code:light-plan', // the tested night plan (12.59): background, guard, grade
};

// ── Geometry ─────────────────────────────────────────────────────────────────────────────────────────────────────
const ELEV_M = { below: -0.6, low: -0.2, level: 0, high: 1.0, overhead: 1.4, sky: 1000 };
// Where a source is: its own coordinate, else its fixture object's, else the object it is anchored to (P1 allows all
// three — Codex x160). Unknown → null (never a guessed distance).
export function sourceCoordOf(source, portrait = null) {
  // Only a complete position counts (Codex x171): a bearing without a distance is unknown, never "mid".
  const full = (c) => Boolean(c?.bearing && (source?.coordMode === 'incoming-direction' || c.radius));
  if (source?.positionEvidence === 'height-only') return null;
  if (full(source?.sceneCoord)) return source.sceneCoord;
  const obj = (id) => (portrait?.objects || []).find((o) => o.id === id);
  return full(obj(source?.objectId)?.sceneCoord) ? obj(source.objectId).sceneCoord : full(obj(source?.anchor?.objectId)?.sceneCoord) ? obj(source.anchor.objectId).sceneCoord : null;
}
// Distance (metres) from a source to the subject: the central estimate d and its ±50 % band; null when unknown.
export function distanceToSubject(source, subjectCoord, coord = source?.sceneCoord) {
  if (source.coordMode === 'incoming-direction') return { d: 1e6, band: [1e3, 1e9] };
  // An unplaced subject has no distance to anything (Codex x173).
  if (!coord?.bearing || !subjectCoord?.bearing || (subjectCoord.bearing !== 'centre' && !subjectCoord.radius)) return null;
  const sp = scenePos(subjectCoord);
  const q = scenePos(coord);
  const dz = (ELEV_M[coord.elevation || 'level'] ?? 0) - (ELEV_M[subjectCoord?.elevation || 'level'] ?? 0);
  const d = Math.max(0.4, Math.hypot(q[0] - sp[0], q[1] - sp[1], Math.min(dz, 50)));
  return { d, band: [d * 0.5, d * 1.5] };
}
const deg = (rad) => (rad * 180) / Math.PI;
const angular = (D, r) => deg(2 * Math.atan(D / (2 * r)));
// Edge class from an interval of angular sizes (degrees). Guide (Codex x153 §2.2), to be calibrated on clips:
// crisp < 1°, defined 1–5°, broad > 5°; an interval crossing a boundary is unresolved.
export function edgeOf([lo, hi]) {
  if (!(hi > 0)) return 'unresolved';
  const cls = (a) => (a < 1 ? 'crisp' : a <= 5 ? 'defined' : 'broad');
  return cls(lo) === cls(hi) ? cls(lo) : 'unresolved';
}

// The size classes a portrait may give for the part that throws the light (metres).
export const APERTURE_M = { point: [0.001, 0.03], small: [0.03, 0.15], area: [0.15, 1], extended: [1, 5] };
// Central estimate (geometric means of size and distance) with a ×1.5 band: a band that crosses a class boundary is
// unresolved. Coarse positions make wider intervals meaningless (they would leave every path unresolved).
export function edgeOfSize([dLo, dHi], d) {
  const a = angular(Math.sqrt(dLo * dHi), d);
  return { edge: edgeOf([a / 1.5, a * 1.5]), angleDeg: Math.round(a * 100) / 100 };
}

// Paths of one portrait source: one per emitting part of its family; the shade's own glow is seen, it lights nothing.
export function pathsOf(source, { subjectCoord = null, portrait = null } = {}) {
  const fam = ATLAS.families[source.family] ? source.family : 'unknown';
  const F = ATLAS.families[fam];
  const dist = distanceToSubject(source, subjectCoord, sourceCoordOf(source, portrait));
  const [rLo, rHi] = dist ? dist.band : [null, null];
  return F.parts.map((part) => {
    let edge = 'unresolved';
    let angleDeg = null;
    // A sky has a direction (its open side): broad, never "even" (an even face is the failure the atlas warns about).
    if (part.distribution === 'environment') edge = 'broad';
    else if (part.angularDeg) edge = edgeOf(part.angularDeg);
    else if (part.sizeM && dist) {
      // The portrait's observed size of the part that throws the light narrows the family's prior; evidence that
      // contradicts the prior (no overlap) leaves the edge unresolved.
      const obs = !part.lineWidthM && !part.visibleOnly && APERTURE_M[source.apertureSize];
      const D = obs ? [Math.max(part.sizeM[0], obs[0]), Math.min(part.sizeM[1], obs[1])] : part.sizeM;
      if (D[0] > D[1]) edge = 'unresolved';
      else if (part.lineWidthM) {
        // A line is defined across and soft along: one edge only when both axes agree, else unresolved.
        const across = edgeOfSize(part.lineWidthM, dist.d); const along = edgeOfSize(part.sizeM, dist.d);
        edge = across.edge === along.edge ? across.edge : 'unresolved'; angleDeg = across.angleDeg;
      } else ({ edge, angleDeg } = edgeOfSize(D, dist.d));
    }
    return {
      id: `path:${source.id}:${part.part}`, sourceId: source.id, family: fam, part: part.part, edge, angleDeg,
      throw: part.throw || 'unknown', lightsTargets: !part.visibleOnly, weak: Boolean(part.weak), secondary: Boolean(part.secondary),
      distanceM: rLo == null ? null : [Math.round(rLo * 10) / 10, Math.round(rHi * 10) / 10],
    };
  });
}

// The edge of a light contribution, decided by code (stage B): a direct light takes the edge of its source's lighting
// path; an added film light takes its motivating source's; bounce and ambient light are broad. The words the writer
// gets for it; unresolved gives none (Codex x153 §4.1).
export const EDGE_WORDS = { crisp: 'hard, sharp-edged', defined: 'clear-edged, with a short soft transition', broad: 'soft, with a wide gradual edge', shadowless: 'even, with no distinct shadow edge', unresolved: null };
export function contributionEdge(c, portrait, { subjectCoord = null } = {}) {
  if (['bounce', 'ambient'].includes(c.kind)) return 'broad';
  if (c.kind === 'subtractive' || c.kind === 'specular') return 'unresolved';
  const sid = c.kind === 'creative-unseen' ? c.motivationEmitterId : c.emitterId;
  const src = (portrait?.sources || []).find((s) => s.id === sid);
  if (!src) return 'unresolved';
  const lit = pathsOf(src, { subjectCoord, portrait }).filter((p) => p.lightsTargets);
  const edges = [...new Set(lit.map((p) => p.edge))];
  return edges.length === 1 ? edges[0] : 'unresolved';
}

// ── Protected claims ─────────────────────────────────────────────────────────────────────────────────────────────
// The night plan (crew.js lightPlan) as claims: the background stays below the face and unreadable, the frame's lit
// sources are only the allowed ones, the blacks stay deep. Their sentences are the tested 12.59 bytes; the claims are
// what later passes may not weaken.
export function protectedClaims(lightPlan, { backgroundNames = [] } = {}) {
  if (!lightPlan) return [];
  // A picture's own-sources guard alone (no dark plan) protects only which sources glow (Denis 11.12, Codex x217).
  if (!lightPlan.background) return lightPlan.guard ? [{ id: 'claim:only-allowed-glow', kind: 'sources', target: 'frame', relation: 'only-allowed-sources', sentence: lightPlan.guard, owner: OWNERS.protected }] : [];
  const claims = [{ id: 'claim:bg-below-face', kind: 'exposure', target: 'background', relation: 'below-face', minEv: 1.25, sentence: lightPlan.background, owner: OWNERS.protected, backgroundNames },
    { id: 'claim:bg-unreadable', kind: 'readability', target: 'background', relation: 'large-shapes-only', owner: OWNERS.protected, backgroundNames },
    { id: 'claim:deep-blacks', kind: 'tone', target: 'frame', relation: 'deep-blacks', sentence: lightPlan.grade, owner: OWNERS.protected }];
  if (lightPlan.guard) claims.push({ id: 'claim:only-allowed-glow', kind: 'sources', target: 'frame', relation: 'only-allowed-sources', sentence: lightPlan.guard, owner: OWNERS.protected });
  return claims;
}

// The director's intents as claims (owner B), with EV bands (internal; never written as numbers). Codex x153 §3.2.
export const INTENT_EV = {
  faceOverBackground: { 'much-brighter': [1.5, null], brighter: [0.75, 1.5], similar: [-0.75, 0.75], darker: [null, -0.75], silhouette: [null, -2] },
  modelling: { flat: [0, 0.5], gentle: [0.5, 1.5], strong: [1.5, 3], severe: [3, null] },
};
export function intentClaims(intents, { backgroundNames = [] } = {}) {
  if (!intents) return [];
  const out = [];
  const fb = intents.faceOverBackground;
  if (fb) out.push({ id: 'claim:intent-face-over-background', kind: 'exposure', target: 'background', relation: fb, evBand: INTENT_EV.faceOverBackground[fb], owner: OWNERS.intent, backgroundNames });
  if (intents.modelling) out.push({ id: 'claim:intent-modelling', kind: 'modelling', target: 'face', relation: intents.modelling, evBand: INTENT_EV.modelling[intents.modelling], owner: OWNERS.intent });
  // The whole frame's level (Denis 11.12): it selects the code's wording, so it is part of the book (never protective).
  if (intents.overallLevel) out.push({ id: 'claim:intent-overall-level', kind: 'level', target: 'frame', relation: intents.overallLevel, owner: OWNERS.intent });
  if (intents.backgroundReadability) out.push({ id: 'claim:intent-background-readability', kind: 'readability', target: 'background', relation: intents.backgroundReadability, owner: OWNERS.intent, backgroundNames });
  return out;
}
// Does a background stay below the face by some claim? The protected plan, or a director intent that wants the face
// brighter or the background unreadable (a silhouette or a similar/darker face wants the opposite: no protection).
export function backgroundProtection(claims) {
  const p = claims.find((c) => c.id === 'claim:bg-below-face');
  if (p) return { claim: p, protected: true };
  const i = claims.find((c) => c.id === 'claim:intent-face-over-background' && ['brighter', 'much-brighter'].includes(c.relation))
    || claims.find((c) => c.id === 'claim:intent-background-readability' && c.relation === 'large-shapes-only');
  return i ? { claim: i, protected: false } : null;
}
// Lit side over shadow side of the face from the department's relative strengths: (key + fill) / fill, in EV.
export function modellingEv(contributions = []) {
  const sum = (roles) => contributions.filter((c) => roles.includes(c.role) && Number.isFinite(Number(c.relativeStrength))).reduce((a, c) => a + Number(c.relativeStrength), 0);
  const K = sum(['key']); const F = sum(['fill', 'ambient']);
  if (!(K > 0)) return null;
  return F > 0 ? Math.round(Math.log2((K + F) / F) * 100) / 100 : Infinity;
}
const inBand = (v, [lo, hi]) => v != null && (lo == null || v >= lo) && (hi == null || v <= hi);

// ── Pressure (accumulation) ──────────────────────────────────────────────────────────────────────────────────────
// Statements that push a protected background up (brighter or more readable). Weights are renderer-response data from
// Gate 1 (Codex x153 §4.6), not physics; the limit is what one protected background tolerates.
export const PRESSURE = [
  { kind: 'detail-legibility', weight: 3, re: /\b(?:legible|readable|readability|discernible|crisp detail|in detail|clearly visible|clear detail)\b/i },
  { kind: 'faint-visibility', weight: 2, re: /\b(?:register(?:s|ed)?|reads? as|visible, (?:though|but|if) (?:faint|dim)|(?:faintly|softly|dimly|still|partly|partially) (?:visible|readable|seen|lit)|remain(?:s)? (?:faintly |softly )?visible|stay(?:s)? visible|keep(?:s)? (?:their |its )?(?:shape|detail|outline)s?|outlines? (?:stay|remain|show)|edges? (?:remain|stay|show|catch))\b/i },
  { kind: 'lift', weight: 2, re: /\b(?:lift(?:s|ed|ing)?|brighten(?:s|ed|ing)?|illuminat(?:es|ed|ing)|reveal(?:s|ed|ing)?|lit up|washes?)\b/i },
  { kind: 'light-material', weight: 1, re: /\b(?:cream|white|pale|ivory|beige|plaster|light[- ](?:wood|wall|walls|stone))\b/i },
  { kind: 'uncontrolled-soft-spill', weight: 1, re: /\b(?:soft (?:key|fill|wash|spill)|even(?:ly)? (?:lit|light)|wrap(?:s|ping)? (?:around )?the (?:room|background))\b/i },
];
const DARKENING = /\b(?:dark(?:er|ens?)?|deep(?:er)? shadow|shadowed|falls? (?:off|away|into)|near[- ]black|black|dim(?:mer)?|silhouett)/i;
// "behind her" is also a light direction ("light from behind her"), so it is not a background word.
const BG_WORDS = /\b(?:background|far (?:wall|side)|corners?|the room)\b/i;

// Does a statement talk about the protected background? By the background's own names (the place and the things
// behind the focus) or by plain background words.
// Names match by their stem (shelves ~ shelf: the first four letters of a word of five or more).
const stemOf = (w) => (w.length >= 5 ? w.slice(0, 4) : w);
// A name counts by its head noun only — the word before its first preposition ("the pendant above the near counter" →
// pendant), never "above", "near" or "bright" (a 9.12 dry run removed "readable above the rim" for "above").
const PREP = /\s(?:above|over|under|below|beyond|across|by|near|on|in|at|behind|of|with|from|to|beside|next|along|against|around)\s.*$/;
export const headNoun = (n) => { const w = String(n || '').toLowerCase().replace(/^(?:the|a|an) /, '').replace(PREP, '').match(/\p{L}+/gu) || []; return w.length ? w[w.length - 1] : null; };
export function aboutBackground(text, names = []) {
  const t = String(text || '').toLowerCase();
  if (BG_WORDS.test(t)) return true;
  const words = new Set((t.match(/\p{L}+/gu) || []).map(stemOf));
  return names.map(headNoun).filter((w) => w && w.length > 2).some((w) => words.has(stemOf(w)));
}

// Every statement's pressure on the protected background. A statement that only darkens the background is no pressure;
// "dark shelves stay legible" is (legibility beats the word dark).
// target "background" (a typed statement about the background: a light result on a thing behind the focus, a colour
// word of the background's surfaces) skips the word test.
// A clause about a person ("leaves her eyes readable") is not about the background, even when the same sentence goes on
// to the background (9.12 dry run E: "…her eyes readable beneath her brow and the kitchen broad and dim").
// "their" is left out: it carries things as often as people ("their outlines remain visible").
const PERSON = /\b(?:her|his|she|he|face|faces|eyes?|cheeks?|brows?|jaw|chin|lips?|skin|hair|forehead|nose|neck|hands?|fingers?|shoulders?|collar|shirt|jacket)\b/i;
const clauses = (t) => String(t).split(/[;:,]|\s(?:and|but|while|with)\s/i).map((x) => x.trim()).filter(Boolean);
export function pressureOf(text, names = [], { target = null } = {}) {
  if (target !== 'background' && !aboutBackground(text, names)) return [];
  // The pushing words count where they stand: in a clause that names the background, or in a clause about no person
  // (a pronoun may carry the background: "dark shelves stay subdued, their edges still readable").
  // A typed background statement is read the same way: its clauses about a person do not count (Codex x162).
  const cl = clauses(text);
  const where = cl.filter((c) => aboutBackground(c, names) || !PERSON.test(c));
  const hits = PRESSURE.filter((p) => where.some((c) => p.re.test(c))).map((p) => ({ kind: p.kind, weight: p.weight }));
  if (!hits.length) return [];
  const onlyMaterialOrSoft = hits.every((h) => h.kind === 'light-material' || h.kind === 'uncontrolled-soft-spill');
  if (onlyMaterialOrSoft && DARKENING.test(text)) return [];
  return hits;
}

// Sum the pressure of every statement (by its owner) against the protected background claim. limit 1: one light-material
// word may stand (a real surface colour), anything that adds legibility, visibility or lift does not.
export function accumulate(statements, claims, { limit = 1 } = {}) {
  const bg = backgroundProtection(claims)?.claim;
  if (!bg) return { target: null, total: 0, limit, pressures: [], verdict: 'no protected background' };
  const pressures = [];
  for (const s of statements) {
    const hits = pressureOf(s.text, bg.backgroundNames || [], { target: s.target || null });
    if (hits.length) pressures.push({ owner: s.owner, field: s.field, path: s.path || null, text: s.text, hits, weight: hits.reduce((a, h) => a + h.weight, 0) });
  }
  const total = pressures.reduce((a, p) => a + p.weight, 0);
  return { target: 'background', claim: bg.id, total, limit, pressures, verdict: total > limit ? 'reject' : 'ok' };
}

// ── The light book ───────────────────────────────────────────────────────────────────────────────────────────────
export function buildLightBook({ portrait = null, analysis = null, lightPlan = null, statements = [], backgroundNames = [], intents = null, contributions = [], intentConflicts = [] } = {}) {
  const subject = analysis?.scene?.entities?.find((e) => e.id === analysis?.shot?.camera?.lookAtEntityId) || analysis?.scene?.entities?.find((e) => e.kind === 'person') || null;
  const sources = (portrait?.sources || []).filter((s) => s.state !== 'off');
  const paths = sources.flatMap((s) => pathsOf(s, { subjectCoord: subject?.sceneCoord || null, portrait }));
  const claims = [...protectedClaims(lightPlan, { backgroundNames }), ...intentClaims(intents, { backgroundNames })];
  // The protected plan wins over a director intent that wants the background brighter (recorded, not silent).
  const conflicts = [...intentConflicts];
  const fb = claims.find((c) => c.id === 'claim:intent-face-over-background');
  if (lightPlan?.background && fb && !['brighter', 'much-brighter'].includes(fb.relation)) conflicts.push({ claims: ['claim:bg-below-face', fb.id], resolution: 'protected plan wins' });
  const rd = claims.find((c) => c.id === 'claim:intent-background-readability');
  if (lightPlan?.background && rd && rd.relation !== 'large-shapes-only') conflicts.push({ claims: ['claim:bg-unreadable', rd.id], resolution: 'protected plan wins' });
  const pressure = accumulate(statements, claims);
  const protection = backgroundProtection(claims);
  const mi = claims.find((c) => c.id === 'claim:intent-modelling');
  const mEv = modellingEv(contributions);
  const checks = { modelling: mi ? { intent: mi.relation, band: mi.evBand, fromStrengths: mEv, verdict: mEv == null ? 'unknown' : inBand(mEv, mi.evBand) ? 'ok' : 'off-band' } : null };
  return { schema: LIGHT_SCHEMA, atlas: ATLAS.version, owners: OWNERS, paths, claims, conflicts, protection: protection ? { claimId: protection.claim.id, protected: protection.protected } : null, pressure, checks, backgroundNames };
}

// Every light statement the passes made for this shot, with its owner and, where the record says it, its target:
// C1 results on things behind the focus are typed "background"; C4 colour words are about the whole frame; B and C3
// prose by words. (Stage B step 2: observed only — step 6 enforces.)
export function statementsOf({ analysis = null, director = null, c1 = null, c3 = null, c4 = null, map = null } = {}) {
  const ents = analysis?.scene?.entities || [];
  const F = map?.debug?.F || 0;
  // Things clearly behind the focus (never a person), plus the place itself.
  const fixtures = new Set((analysis?.scene?.emitters || []).map((m) => m.entityId).filter(Boolean));
  const behind = new Set((map?.debug?.items || []).filter((x) => x.z?.[0] > F * 1.15 && ents.find((e) => e.id === x.id)?.kind !== 'person' && !fixtures.has(x.id) && ents.find((e) => e.id === x.id)?.kind !== 'light-fixture').map((x) => x.id));
  const placeId = analysis?.scene?.environment?.placeObjectId;
  if (placeId) behind.add(placeId);
  const out = [];
  for (const c of c1?.contributions || []) for (const t of c.targetResults || []) {
    out.push({ owner: 'C1', field: `contribution:${c.id}:${c.role || c.kind}`, text: t.effect, ...(t.entityId && behind.has(t.entityId) ? { target: 'background' } : {}) });
  }
  for (const k of ['separation', 'exposure']) { const a = c1?.audit?.[k]; if (a?.status === 'use' && a.result) out.push({ owner: 'C1', field: `audit:${k}`, text: a.result }); }
  for (const [k, v] of Object.entries(director?.styleParameters || {})) if (v?.value) out.push({ owner: 'B', field: `style:${k}`, text: v.value });
  if (c3?.result) out.push({ owner: 'C3', field: 'result', text: c3.result });
  if (c3?.zones?.far) out.push({ owner: 'C3', field: 'zones.far', text: c3.zones.far, target: 'background' });
  for (const k of ['curve', 'blacks', 'highlights', 'skin', 'finish']) if (c4?.[k]) out.push({ owner: 'C4', field: k, text: c4[k] });
  for (const p of c4?.paletteUse || []) out.push({ owner: 'C4', field: 'palette', text: p });
  const backgroundNames = [...behind].map((id) => ents.find((e) => e.id === id)?.name).filter(Boolean);
  return { statements: out, backgroundNames };
}

// Stage B step 6: before the writer, every statement that pushes the protected background is taken out of the writer
// view (recorded with its reason, never silently). Returns what was removed.
export function enforceBackground(writerView, pressure) {
  const removed = [];
  if (!pressure || pressure.verdict === 'no protected background') return removed;
  // Everything with legibility, visibility or lift goes; light-material cues stay only within the budget (the first
  // one point), the rest go too (Codex x160: the budget is enforced, not only recorded).
  const bad = new Set(pressure.pressures.filter((p) => p.hits.some((h) => h.kind !== 'light-material')).map((p) => p.text));
  let budget = pressure.limit ?? 1;
  for (const p of pressure.pressures.filter((q) => q.hits.every((h) => h.kind === 'light-material' || h.kind === 'uncontrolled-soft-spill'))) {
    if (budget >= p.weight) budget -= p.weight; else bad.add(p.text);
  }
  if (writerView.colour?.palette) writerView.colour.palette = writerView.colour.palette.filter((w) => (bad.has(w) ? (removed.push({ where: 'colour palette', text: w, why: 'light material beyond the background budget' }), false) : true));
  if (!bad.size) return removed;
  const take = (where, text) => { removed.push({ where, text, why: 'pushes the protected background brighter or more readable' }); };
  for (const l of writerView.lightingResults || []) l.results = (l.results || []).filter((r) => (bad.has(r) ? (take('light result', r), false) : true));
  writerView.lightingResults = (writerView.lightingResults || []).filter((l) => (l.results || []).length);
  for (const k of ['contrast', 'skin', 'shadows', 'highlights', 'finish']) if (writerView.colour?.[k] && bad.has(writerView.colour[k])) { take(`colour ${k}`, writerView.colour[k]); delete writerView.colour[k]; }
  for (const [k, v] of Object.entries(writerView.style?.parameters || {})) if (bad.has(v)) { take(`style ${k}`, v); delete writerView.style.parameters[k]; }
  if (writerView.atmosphere?.zones) writerView.atmosphere.zones = writerView.atmosphere.zones.filter((z) => (bad.has(z.replace(/^[^:]+:\s*/, '')) ? (take('atmosphere zone', z), false) : true));
  if (writerView.atmosphere?.result && bad.has(writerView.atmosphere.result)) { take('atmosphere', writerView.atmosphere.result); writerView.atmosphere.result = null; }
  if (writerView.exposure && bad.has(writerView.exposure)) { take('exposure', writerView.exposure); delete writerView.exposure; }
  return removed;
}

// Stage B (Codex x161 #1): the protected plan is known before the light department plans, so the director's wishes
// are resolved against it first — the department gets the resolved intents, conflicts are recorded.
export function resolveIntents(intents, planPreview) {
  const out = { ...(intents || {}) };
  const conflicts = [];
  // The dark wording is chosen only when the director already wants a much brighter face and an unreadable
  // background (Codex x221 #1): nothing is rewritten; a disagreement would be a defect, recorded, never resolved here.
  if (planPreview?.background) {
    if (out.faceOverBackground !== 'much-brighter') conflicts.push({ claims: ['claim:bg-below-face', 'claim:intent-face-over-background'], wanted: out.faceOverBackground || null, resolution: 'not rewritten' });
    if (out.backgroundReadability !== 'large-shapes-only') conflicts.push({ claims: ['claim:bg-unreadable', 'claim:intent-background-readability'], wanted: out.backgroundReadability || null, resolution: 'not rewritten' });
  }
  return { intents: out, conflicts };
}

// Every light statement as it stands in the final writer view, by its path (Codex x161 #2): what the writer will
// render is what is checked and removed. Targets are typed where the record says them: a light result on a thing behind
// the focus, the far zone of the air, palette words (the whole frame — the background included) unless they are the
// subject's own (its clothes in the author's words).
export function viewStatements(writerView = {}, { contributions = [], retained = [], behind = new Set(), subjectWords = [] } = {}) {
  const out = [];
  const subj = new Set(subjectWords.map((w) => String(w).toLowerCase()));
  (writerView.lightingResults || []).forEach((l, i) => (l.results || []).forEach((r, j) => {
    const c = contributions.find((x) => x.id === retained[i]?.id);
    const t = (c?.targetResults || []).find((x) => x.effect === r);
    out.push({ owner: 'C1', path: `lightingResults[${i}].results[${j}]`, text: r, ...(t?.entityId && behind.has(t.entityId) ? { target: 'background' } : {}) });
  }));
  const col = writerView.colour || {};
  // A palette entry is the subject's own only by a thing word of the subject (linen, jacket), never by a colour word
  // (white, cream, pale) it happens to share (Codex x162).
  const COLOURISH = /^(?:white|cream|ivory|beige|pale|light|warm|cool|soft|dark|deep|black|brown|grey|gray|amber|golden|gold|green|blue|red|pink|yellow|orange|neutral|muted|rich|bright|honey|tan|olive|navy|rose|silver)$/;
  (col.palette || []).forEach((p, k) => { const own = (String(p).toLowerCase().match(/\p{L}+/gu) || []).some((w) => w.length > 3 && !COLOURISH.test(w) && subj.has(w)); out.push({ owner: 'C4', path: `colour.palette[${k}]`, text: p, ...(own ? {} : { target: 'background' }) }); });
  for (const k of ['contrast', 'skin', 'shadows', 'highlights', 'finish']) if (col[k]) out.push({ owner: 'C4', path: `colour.${k}`, text: col[k] });
  const air = writerView.atmosphere || null;
  if (air?.result) out.push({ owner: 'C3', path: 'atmosphere.result', text: air.result });
  (air?.zones || []).forEach((z, k) => out.push({ owner: 'C3', path: `atmosphere.zones[${k}]`, text: z, ...(/^far behind:/i.test(z) ? { target: 'background' } : {}) }));
  (air?.physics || []).forEach((p, k) => out.push({ owner: 'C3', path: `atmosphere.physics[${k}]`, text: p }));
  for (const [k, v] of Object.entries(writerView.style?.parameters || {})) if (v) out.push({ owner: 'B', path: `style.parameters.${k}`, text: v });
  if (writerView.exposure) out.push({ owner: 'C1', path: 'exposure', text: writerView.exposure });
  (writerView.surfaces || []).forEach((sf, k) => out.push({ owner: 'D', path: `surfaces[${k}]`, text: sf }));
  return out;
}

// Removes statements by path (never by text): everything with legibility, visibility or lift; light-material cues
// beyond the budget. Returns what was removed.
export function enforceByPath(writerView, pressure) {
  const removed = [];
  if (!pressure || pressure.verdict === 'no protected background') return removed;
  const drop = new Set(pressure.pressures.filter((p) => p.hits.some((h) => h.kind !== 'light-material')).map((p) => p.path));
  let budget = pressure.limit ?? 1;
  for (const p of pressure.pressures.filter((q) => q.hits.every((h) => h.kind === 'light-material' || h.kind === 'uncontrolled-soft-spill'))) { if (budget >= p.weight) budget -= p.weight; else drop.add(p.path); }
  const gone = (path) => drop.has(path);
  (writerView.lightingResults || []).forEach((l, i) => { l.results = (l.results || []).filter((r, j) => (gone(`lightingResults[${i}].results[${j}]`) ? (removed.push({ path: `lightingResults[${i}].results[${j}]`, text: r }), false) : true)); });
  writerView.lightingResults = (writerView.lightingResults || []).filter((l) => (l.results || []).length);
  const col = writerView.colour;
  if (col?.palette) col.palette = col.palette.filter((p, k) => (gone(`colour.palette[${k}]`) ? (removed.push({ path: `colour.palette[${k}]`, text: p }), false) : true));
  for (const k of ['contrast', 'skin', 'shadows', 'highlights', 'finish']) if (col?.[k] && gone(`colour.${k}`)) { removed.push({ path: `colour.${k}`, text: col[k] }); delete col[k]; }
  const air = writerView.atmosphere;
  if (air) {
    if (air.result && gone('atmosphere.result')) { removed.push({ path: 'atmosphere.result', text: air.result }); air.result = null; }
    if (air.zones) air.zones = air.zones.filter((z, k) => (gone(`atmosphere.zones[${k}]`) ? (removed.push({ path: `atmosphere.zones[${k}]`, text: z }), false) : true));
    if (air.physics) air.physics = air.physics.filter((p, k) => (gone(`atmosphere.physics[${k}]`) ? (removed.push({ path: `atmosphere.physics[${k}]`, text: p }), false) : true));
  }
  for (const k of Object.keys(writerView.style?.parameters || {})) if (gone(`style.parameters.${k}`)) { removed.push({ path: `style.parameters.${k}`, text: writerView.style.parameters[k] }); delete writerView.style.parameters[k]; }
  if (writerView.exposure && gone('exposure')) { removed.push({ path: 'exposure', text: writerView.exposure }); delete writerView.exposure; }
  if (writerView.surfaces) writerView.surfaces = writerView.surfaces.filter((sf, k) => (gone(`surfaces[${k}]`) ? (removed.push({ path: `surfaces[${k}]`, text: sf }), false) : true));
  return removed.map((r) => ({ ...r, why: 'pushes the protected background brighter or more readable' }));
}
