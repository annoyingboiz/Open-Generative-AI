// Shot map v2.1 (docs/research/cinema-atlas/shot-map-v2.md, contracts: codex-x104-v2-review.md §3).
// Auto-direct for Seedance runs in three text-model passes with code between them:
//   pass 1 (analysis, with pictures) → scene + shot facts;  pass 2 (cinematography plan) → how the light and style work;
//   resolveShot (this file) → precedence, geometry, focus physics, light paths, calibration, conflicts, writer view;
//   pass 3 (writer) → the prompt from the writer view only;  validateWritten (this file) → checks the prompt.
// Phase 1: one static (or handheld) shot, focus fixed or deep. Numbers never reach the video model.
import { cleanLook, cameraOf, APERTURES, SHOT_HEIGHT_M, CROP, SHOT_WORDS, shotFraming, SEEDANCE_PERSPECTIVE, perspectiveOf } from './look.js';

export class ShotMapError extends Error {}

// ── Enums ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// A light result that names a side of its own (the linked sentence of a placed light says the side).
export const SIDED_RESULT = /\b(?:screen[- ](?:left|right)|frame (?:left|right)|(?:her|his|their) (?:left|right))\b/i;
export const BEARINGS = ['axis-forward', 'forward-right', 'axis-right', 'back-right', 'axis-back', 'back-left', 'axis-left', 'forward-left', 'centre'];
const BEARING_DEG = { 'axis-forward': 0, 'forward-right': 45, 'axis-right': 90, 'back-right': 135, 'axis-back': 180, 'back-left': 225, 'axis-left': 270, 'forward-left': 315 };
export const RADII = ['contact', 'near', 'mid', 'far', 'infinite'];
export const ELEVATIONS = ['below', 'low', 'level', 'high', 'overhead', 'sky'];
export const LAYERS = ['extreme-foreground', 'foreground', 'focus', 'near', 'middle', 'far', 'infinity'];
const FRONT = new Set(['extreme-foreground', 'foreground']);
export const PRESENCE = ['required', 'allowed', 'forbidden'];
export const FRAME_STATES = ['visible', 'offFrame', 'unknown'];
export const READABILITY = ['critical', 'readable', 'may-be-soft', 'must-be-soft'];
export const SCALES = ['tabletop', 'small-room', 'medium-room', 'large-interior', 'long-interior', 'street', 'landscape'];
export const REGIONS = ['left', 'centre', 'right', 'upper-left', 'upper-centre', 'upper-right', 'lower-left', 'lower-centre', 'lower-right', 'edge', 'full-frame'];
export const SHOTS = Object.keys(SHOT_HEIGHT_M);
export const ROLES = ['character', 'wardrobe', 'place', 'background-piece', 'object', 'style'];
const KINDS = ['person', 'animal', 'product', 'prop', 'architecture', 'landscape', 'atmosphere', 'light-fixture', 'surface'];
const EMITTER_SIZES = ['point', 'small', 'area', 'extended'];
export const CONTRIBUTION_KINDS = ['direct', 'ambient', 'bounce', 'specular', 'creative-unseen', 'subtractive', 'atmospheric'];
const SOURCES = ['task-lock', 'user-text', 'panel', 'reference-role', 'measured', 'reference-observation', 'astra-inference'];
const FACT_BLOCKS = ['subject', 'action', 'scene', 'style', 'sound', 'dialogue', 'keep', 'focus', 'light', 'framing', 'camera'];

// Private distance priors (metres, never in a prompt). Front layers: from the camera. Behind: behind the framed subject.
const BEHIND = {
  tabletop: { near: [0.05, 0.2], middle: [0.2, 0.6], far: [0.6, 2] },
  'small-room': { near: [0.2, 0.6], middle: [0.6, 1.5], far: [1.5, 4] },
  'medium-room': { near: [0.3, 1], middle: [1, 3], far: [3, 8] },
  'large-interior': { near: [0.5, 2], middle: [2, 8], far: [8, 20] },
  'long-interior': { near: [1, 3], middle: [3, 12], far: [12, 40] },
  street: { near: [1, 3], middle: [3, 15], far: [15, 80] },
  landscape: { near: [2, 10], middle: [10, 100], far: [100, 1000] },
};
const FRONT_PRIOR = { tabletop: [0.05, 0.2], 'small-room': [0.15, 0.75], 'medium-room': [0.2, 1], 'large-interior': [0.3, 2], 'long-interior': [0.3, 2], street: [0.5, 3], landscape: [1, 10] };
const INFINITY_M = 1e5;

// ── Physics ───────────────────────────────────────────────────────────────────────────────────────────────────────
// Thin lens, any distance: c(z) = f²/N · |z − F| / (z · (F − f)); share of the frame width = c / sensor width (mm).
export function defocusShare({ f, n, F, z, crop = 1 }) {
  const fa = f / crop;
  if (!(n > 0) || !(F > fa) || !(z > 0)) return 0;
  return (100 * (((fa * fa) / n) * Math.abs(z - F)) / (z * (F - fa))) / (36 / crop);
}
// Camera distance (mm) for a frame `fieldH` metres tall on its short side.
export function focusDistanceMm({ f, crop = 1, fieldH }) {
  const fa = f / crop;
  const m = (24 / crop) / (fieldH * 1000);
  return (fa * (1 + m)) / m;
}
// Hyperfocal (mm), one circle of confusion per format: 1/1500 of the frame width.
export const hyperfocalMm = ({ f, n, crop = 1 }) => { const fa = f / crop; return (fa * fa) / (n * (36 / crop / 1500)) + fa; };
const LEVEL_MIN = [['dissolved', 3.5], ['strong', 1.6], ['soft', 0.7], ['slight', 0.25], ['sharp', -1]];
export const levelOf = (pct) => LEVEL_MIN.find(([, min]) => pct >= min)[0];
const LEVEL_RANK = { sharp: 0, slight: 1, soft: 2, strong: 3, dissolved: 4 };
// What each family is asked for, apart from physics: Seedance under-blurs (5.12–12.33), so one step stronger from soft.
export const CALIBRATION = { seedance: { sharp: 'sharp', slight: 'slight', soft: 'strong', strong: 'dissolved', dissolved: 'dissolved' } };
export const LAYER_WORDS = {
  sharp: 'sharp and clearly readable',
  slight: 'only slightly soft, clearly readable',
  soft: 'clearly soft: the larger shapes still read, small details do not',
  // Behind the focus a heavy blur is a wash of colour, not a list of things: naming the shelves, plants and cups made
  // Seedance draw them (edge 3.9 px against 7 px physics); "a smooth wash" gave 7.3–7.9 px (12.40, café A).
  // Then "beyond the focal plane … round bokeh; the blur stays the same" with the picture's depth of field excluded:
  // 8.3 · 6.3 · 6.1 px against 3.6 · 4.0 · 5.7, place kept (12.47).
  // The "beyond the focal plane" part rides in the focus sentence, which is written word for word (the writer
  // shortened it inside the layer: v41 dry run).
  strong: 'large, unreadable soft shapes of their own colours with round bokeh',
  dissolved: 'large, unreadable soft shapes of their own colours with round bokeh',
};
// What the author named behind the focus stays named under a heavy blur: a wash swallowed the painting and the
// doorway of the reverse (12.41, R180).
export const NAMED_WORDS = { strong: 'soft blurry shapes of their own colours; details unreadable', dissolved: 'soft blurry shapes of their own colours; nothing readable' };
// The author named things behind the focus (R180, 12.49: 12.0 · 3.9 · 3.7 px against 6.9 at the café): the focal-plane
// and steady-blur parts of the wash, never "dissolves" (it erased the named painting and doorway, 12.45).
// Outside the wash a layer of the picture may have to stay readable (R45 counter): this shot's focus decides (Codex x116).
export const PICTURE_DOF = "its own depth of field and edge sharpness (this shot's focus decides how sharp each part is)";
export const NAMED_FOCUS = 'lies beyond the focal plane, its details unreadable; the background blur stays the same through the whole shot';
export const WASH_FOCUS = 'lies beyond the focal plane and dissolves into large, unreadable soft shapes with round bokeh; the background blur stays the same through the whole shot';
// In front of the focus a heavy blur stays a thing: "melted… nothing readable" erased the man at the lens in both
// versions; "out of focus, a large soft shape" with its visible part and size drew him (12.40, corridor C).
export const FRONT_WORDS = {
  sharp: 'sharp and clearly readable',
  slight: 'only slightly soft',
  soft: 'out of focus, soft',
  strong: 'out of focus, a soft shape of its own colours',
  dissolved: 'out of focus, a soft shape of its own colours',
};
// How much of the frame width a thing at the lens fills, in words.
export const shareWords = (x) => (x == null ? null : x >= 0.45 ? 'about half of the frame' : x >= 0.28 ? 'about a third of the frame' : x >= 0.18 ? 'about a quarter of the frame' : 'a small part of the frame');
// A place picture seen from the other side: its layout and openings would come back (windows in the reverse, 12.36,
// 12.40), so it gives only materials and colours.
const MATERIAL_RE = /colou?r|material|wood|plaster|brick|stone|metal|fabric|tile|concrete|marble|paint|finish|texture|tone|palette|trim|surface/i;
const EMITTER_WORDS = {
  small: { sharp: 'lit, crisp, its own shape clear', slight: 'lit, a little soft', soft: 'a soft glowing disc', strong: 'a large soft glowing disc', dissolved: 'a large soft glowing disc' },
  area: { sharp: 'a bright shape with clear edges', slight: 'a bright shape, slightly soft', soft: 'a soft bright patch', strong: 'a soft glowing area without edges', dissolved: 'a soft glowing area without edges' },
};

// Auto focal by shot size (Denis 7.12) and the author's own optics from the text (they win over the panel).
export const AUTO_FOCAL = { full: 35, knees: 35, waist: 50, 'head-shoulders': 85, face: 85 };
export const userShot = (text) => SHOT_WORDS.find(([, re]) => re.test(String(text || '')))?.[0] || null;
export function userOptics(text) {
  const t = String(text || '');
  const mm = /(?:^|[^\p{L}\p{N}.])(\d{2,3})\s?(?:mm|мм)(?![\p{L}])/iu.exec(t);
  const fn = /(?:^|[^\p{L}\p{N}])[fƒ]\s?\/\s?(\d{1,2}(?:[.,]\d)?)(?![\d])/iu.exec(t);
  const focal = mm && Number(mm[1]) >= 8 && Number(mm[1]) <= 800 ? Number(mm[1]) : null;
  const n = fn ? Number(fn[1].replace(',', '.')) : null;
  return { focal, n: n && n >= 0.7 && n <= 64 ? n : null };
}
const THIN_RE = /\b(?:shallow|thin) focus|\bbokeh\b|\bblurr?(?:ed|y)?\b|\bout of focus\b|\bsoft background\b/i;
const DEEP_RE = /\b(?:deep focus|everything (?:is |stays |in )?(?:in focus|sharp)|all (?:in focus|sharp)|nothing (?:is )?blurred|no blur)\b/i;
const ONLY_LIGHT_RE = /\b(?:the only light|only light(?:ing)? (?:is|comes)|lit only by|no other lights?|available light only|only (?:the )?available light)\b/i;

// ── Normalisation (strict enough to refuse a broken map) ─────────────────────────────────────────────────────────
const str = (v, max = 160) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const strs = (v, max = 12, len = 200) => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : []);
const pick = (v, list, dflt = null) => (list.includes(v) ? v : dflt);
const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const range = (v) => (Array.isArray(v) && v.length === 2 && v.every((x) => num(x) != null && Number(x) >= 0) ? [Math.min(+v[0], +v[1]), Math.max(+v[0], +v[1])] : null);
const coord = (c) => (c && typeof c === 'object' ? { bearing: pick(c.bearing, BEARINGS, null), radius: pick(c.radius, RADII, null), elevation: pick(c.elevation, ELEVATIONS, 'level') } : null);
const box = (b) => (Array.isArray(b) && b.length === 4 && b.every((x) => num(x) != null && x >= 0 && x <= 1) && b[2] > b[0] && b[3] > b[1] ? b.map(Number) : null);

export function normalizeAnalysis(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new ShotMapError('pass 1: not an object');
  const scene = a.scene && typeof a.scene === 'object' ? a.scene : {};
  const shot = a.shot && typeof a.shot === 'object' ? a.shot : {};
  const env = scene.environment && typeof scene.environment === 'object' ? scene.environment : {};
  const ids = new Set();
  const take = (id, what) => { if (!id) throw new ShotMapError(`pass 1: ${what} without id`); if (ids.has(id)) throw new ShotMapError(`pass 1: duplicate id ${id}`); ids.add(id); return id; };
  const entities = (Array.isArray(scene.entities) ? scene.entities : []).slice(0, 60).map((e) => ({
    // Short names (the writer repeats them in the focus sentence): at most 6 words.
    id: take(str(e?.id, 40), 'entity'), kind: pick(e?.kind, KINDS, 'prop'), name: (str(Array.isArray(e?.names) ? e.names[0] : e?.name, 80) || str(e?.id, 40)).split(' ').slice(0, 6).join(' ').replace(/[,;:]$/, ''),
    aliases: strs(Array.isArray(e?.names) ? e.names.slice(1) : [], 4, 80),
    sceneCoord: coord(e?.sceneCoord), surfaceIds: strs(e?.surfaceIds, 8, 30), referenceTags: strs(e?.referenceTags, 6, 40),
    refBox: box(e?.refBox), refTag: str(e?.refTag, 40) || null, anchor: str(e?.anchor, 80) || null,
    source: pick(e?.source, SOURCES, 'astra-inference'), era: str(e?.era, 30) || null,
  }));
  if (!entities.length) throw new ShotMapError('pass 1: no entities');
  const byId = new Map(entities.map((e) => [e.id, e]));
  if ((Array.isArray(scene.emitters) ? scene.emitters.length : 0) > 40) throw new ShotMapError('pass 1: more than 40 light sources');
  const emitters = (Array.isArray(scene.emitters) ? scene.emitters : []).map((m) => {
    const entityId = str(m?.entityId, 40) || null;
    if (entityId && !byId.has(entityId)) throw new ShotMapError(`pass 1: emitter ${m?.id} points to unknown entity ${entityId}`);
    return {
      id: take(str(m?.id, 40), 'emitter'), entityId, kind: str(m?.kind, 40) || 'light',
      coordMode: m?.coordMode === 'incoming-direction' ? 'incoming-direction' : 'position', sceneCoord: coord(m?.sceneCoord),
      state: m?.state === 'off' ? 'off' : 'on', colour: str(m?.colour, 40) || null, hardness: pick(m?.hardness, ['hard', 'soft', 'mixed'], null),
      size: pick(m?.size, EMITTER_SIZES, 'small'), reach: str(m?.reach, 20) || null, source: pick(m?.source, SOURCES, 'astra-inference'), anchor: str(m?.anchor, 80) || null,
    };
  });
  const cam = shot.camera && typeof shot.camera === 'object' ? shot.camera : {};
  if (!Array.isArray(shot.entities) || !shot.entities.length) throw new ShotMapError('pass 1: no shot entities');
  const shotEntities = (Array.isArray(shot.entities) ? shot.entities : []).map((s) => {
    const id = str(s?.entityId, 40);
    if (!byId.has(id)) throw new ShotMapError(`pass 1: shot entity ${id} is not in the scene`);
    return {
      entityId: id, presence: pick(s?.presence, PRESENCE, 'allowed'), frameState: pick(s?.frameState, FRAME_STATES, 'unknown'),
      screenRegion: pick(s?.screenRegion, REGIONS, null), depthLayer: pick(s?.depthLayer, LAYERS, null), depthRangeM: range(s?.depthRangeM),
      readability: pick(s?.readability, READABILITY, null), faceOrientation: str(s?.faceOrientation, 30) || null,
      frameShare: (() => { const v = num(s?.frameShare); return v != null && v > 0 && v <= 1 ? v : null; })(), visiblePart: str(s?.visiblePart, 80) || null,
    };
  });
  const f = shot.focus && typeof shot.focus === 'object' ? shot.focus : {};
  const known = (id) => (id && byId.has(id) ? id : null);
  const focus = { mode: pick(f.mode, ['fixed', 'deep', 'rack', 'track'], 'fixed'), chosenTargetId: known(str(f.chosenTargetId, 40)), targetSurfaceId: str(f.targetSurfaceId, 30) || null,
    extraTargetIds: strs(f.extraTargetIds, 3, 40).filter((x) => byId.has(x)), nearRequiredId: known(str(f.nearRequiredId, 40)), farRequiredId: known(str(f.farRequiredId, 40)), sourceFactId: str(f.sourceFactId, 20) || null };
  const STOP = /^(?:the|and|with|from|that|this|her|his|their|into|onto|over|under|while|then|very|wears?|wearing|is|are)$/i;
  const facts = (Array.isArray(a.authorFacts) ? a.authorFacts : []).slice(0, 40).map((x, i) => {
    const normalized = str(x?.normalized, 400);
    const terms = strs(x?.terms, 8, 40);
    // Every fact can be checked in the final prompt: its own terms, else the longer words of its English form.
    const derived = terms.length ? terms : [...new Set((normalized.match(/[A-Za-z][A-Za-z-]{3,}/g) || []).filter((w) => !STOP.test(w)))].slice(0, 4);
    const block = pick(x?.block, FACT_BLOCKS, 'scene');
    const own = [...new Set((normalized.match(/[A-Za-z][A-Za-z-]{3,}/g) || []).filter((w) => !STOP.test(w)))].slice(0, 5);
    // Optics, framing and focus facts are carried by the resolved fields (the engine), not checked as words: their
    // numbers must not reach the prompt anyway (Codex x104 §3).
    const required = !['camera', 'framing', 'focus'].includes(block);
    return { id: str(x?.id, 20) || `u${i + 1}`, block, original: str(x?.original, 600), normalized,
      required, verbatim: x?.verbatim === true, tags: strs(x?.tags, 8, 40), terms: derived, own };
  }).filter((x) => x.original || x.normalized);
  // The user's request may not vanish: an analysis without the subject or the action is broken (Codex x105).
  if (!facts.some((x) => ['subject', 'action'].includes(x.block))) throw new ShotMapError('pass 1: no subject or action facts');
  const references = (Array.isArray(scene.references) ? scene.references : []).slice(0, 16).map((r) => ({
    tag: str(r?.tag, 40), role: pick(r?.role, ROLES, 'object'), contributes: strs(r?.contributes, 8, 40), excludes: strs(r?.excludes, 8, 40),
    entityIds: strs(r?.entityIds, 12, 40).filter((x) => byId.has(x)), view: coord(r?.viewFrom) ? { from: coord(r.viewFrom), lookAt: pick(r?.viewLookAt, BEARINGS, null) } : null,
    subjectSpot: Array.isArray(r?.subjectSpot) && r.subjectSpot.length === 2 && r.subjectSpot.every((x) => num(x) != null && x >= 0 && x <= 1) ? r.subjectSpot.map(Number) : null,
    placement: str(r?.placement, 120) || null, shotView: pick(r?.shotView, ['same', 'side', 'reverse'], null),
  })).filter((r) => /^@[a-z][a-z0-9_]*$/i.test(r.tag));
  return {
    facts,
    scene: {
      environment: { insideOutside: pick(env.insideOutside, ['interior', 'exterior', 'mixed'], null), placeType: str(env.placeType, 60) || null, placeObjectId: str(env.placeObjectId, 60) || null, scale: pick(env.scale, SCALES, null),
        timeOfDay: str(env.timeOfDay, 40) || null, weather: str(env.weather, 60) || null, era: str(env.era, 30) || null },
      basis: { from: str(scene.basis?.axis?.fromAnchorId, 40) || null, to: str(scene.basis?.axis?.toAnchorId, 40) || null, confidence: num(scene.basis?.axis?.confidence) },
      entities, emitters, references, uncertainties: strs(scene.uncertainties, 8, 200),
    },
    shot: {
      camera: { coord: coord(cam.coord), lookAtEntityId: known(str(cam.lookAtEntityId, 40)), shotSize: pick(cam.shotSize, SHOTS, null), shotSizeSource: pick(cam.shotSizeSource, SOURCES, 'astra-inference'),
        height: str(cam.height, 30) || null, angle: str(cam.angle, 40) || null, behavior: cam.behavior === 'handheld' ? 'handheld' : 'locked-off', fieldHeightM: num(cam.fieldHeightM) },
      entities: shotEntities, focus, ...(known(str(shot.supportEntityId, 40)) ? { supportEntityId: known(str(shot.supportEntityId, 40)) } : {}),
    },
  };
}

export function normalizePlan(p, analysis) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new ShotMapError('pass 2: not an object');
  const ents = new Set(analysis.scene.entities.map((e) => e.id));
  const ems = new Set(analysis.scene.emitters.map((m) => m.id));
  const contributions = (Array.isArray(p.contributions) ? p.contributions : []).slice(0, 16).map((c, i) => ({
    id: str(c?.id, 20) || `c${i + 1}`, kind: pick(c?.kind, CONTRIBUTION_KINDS, null), role: str(c?.role, 30) || null,
    emitterId: ems.has(c?.emitterId) ? c.emitterId : null, motivationEmitterId: ems.has(c?.motivationEmitterId) ? c.motivationEmitterId : null,
    createsEmitter: c?.createsEmitter === true, pathSurfaceIds: strs(c?.pathSurfaceIds, 4, 40),
    targetResults: (Array.isArray(c?.targetResults) ? c.targetResults : []).slice(0, 6).map((t) => ({ entityId: ents.has(t?.entityId) ? t.entityId : null, surfaceId: str(t?.surfaceId, 30) || null, effect: str(t?.effect, 220) })).filter((t) => t.effect && t.entityId),
    relativeStrength: num(c?.relativeStrength), sceneDirection: coord(c?.sceneDirection), hardness: pick(c?.hardness, ['hard', 'soft', 'mixed'], null), colour: str(c?.colour, 40) || null,
  })).filter((c) => c.kind);
  const sp = p.styleParameters && typeof p.styleParameters === 'object' ? p.styleParameters : {};
  const styleParameters = Object.fromEntries(Object.entries(sp).slice(0, 14).map(([k, v]) => [str(k, 30), { value: str(v?.value, 80), authority: pick(v?.authority, ['author', 'panel', 'style'], 'style'), sourceStyle: str(v?.sourceStyle, 40) || null, operation: v?.operation === 'explicit-compromise' ? 'explicit-compromise' : 'select', rule: str(v?.rule, 60) || null }]).filter(([k, v]) => k && v.value));
  const at = p.atmosphere && typeof p.atmosphere === 'object' ? p.atmosphere : {};
  return {
    intent: str(p.intent, 240), priorities: strs(p.priorities, 6, 40), availableLightOnly: p.availableLightOnly === true,
    styles: strs(p.styles, 3, 40), styleParameters, contributions,
    colourRelationship: str(p.colourRelationship, 160) || null,
    atmosphere: { policy: pick(at.policy, ['none', 'haze', 'smoke', 'steam', 'fog', 'dust', 'rain'], 'none'), reason: str(at.reason, 160), result: str(at.result, 200) || null },
    lightScheme: str(p.lightScheme, 20) || null,
  };
}
// A plan when pass 2 failed: no added light, no style, no atmosphere (Codex x104 §3 reduced map).
export const REDUCED_PLAN = { intent: '', priorities: [], availableLightOnly: true, styles: [], styleParameters: {}, contributions: [], colourRelationship: null, atmosphere: { policy: 'none', reason: 'reduced', result: null }, lightScheme: null };

// ── Geometry: scene coordinates → frame directions ───────────────────────────────────────────────────────────
// Coarse positions in metres on the scene basis (y = axis-forward, x = axis-right); radius words → distances.
const RADIUS_M = { contact: 0, near: 1, mid: 3, far: 8, infinite: 1000 };
const wrap = (x) => ((x + 540) % 360) - 180;
const angleOf = ([x, y]) => (Math.atan2(x, y) * 180) / Math.PI; // clockwise from axis-forward
export function scenePos(c, mode = 'position') {
  if (!c?.bearing || c.bearing === 'centre') return [0, 0];
  const r = mode === 'incoming-direction' ? 1000 : RADIUS_M[c.radius || 'mid'];
  const t = (BEARING_DEG[c.bearing] * Math.PI) / 180;
  return [Math.sin(t) * r, Math.cos(t) * r];
}
export const hfovDeg = (f, crop = 1) => (2 * Math.atan(18 / crop / (f / crop)) * 180) / Math.PI;
// The camera looks from its place at the framed subject (Phase 1, static shot); unknown camera → from axis-back.
const camPos = (camCoord) => (camCoord?.bearing && camCoord.bearing !== 'centre' ? scenePos(camCoord) : [0, -3]);
const viewOf = (camCoord, subjPos) => { const c = camPos(camCoord); const v = [subjPos[0] - c[0], subjPos[1] - c[1]]; return Math.hypot(...v) > 1e-6 ? v : [0, 1]; };
// Where the light comes from on the subject, in frame words: the angle between the view and subject → source.
// A place is known with a bearing and a distance (the centre needs none) — Codex x174.
const placedAt = (c) => Boolean(c?.bearing && (c.bearing === 'centre' || c.radius));
export function frameDirection(sourceCoord, camCoord, { subject = null, mode = 'position' } = {}) {
  const sp = subject ? scenePos(subject) : [0, 0];
  // A position without its distance is not a position (Codex x171: a null radius became "mid" and a guessed side): the
  // light is said by its height only.
  // A side needs the subject and the camera placed too (Codex x172/x173): default geometry never makes a side.
  if (!sourceCoord?.bearing || sourceCoord.bearing === 'centre' || (mode !== 'incoming-direction' && (!sourceCoord.radius || !placedAt(subject) || !placedAt(camCoord)))) return { words: ['overhead', 'sky', 'high'].includes(sourceCoord?.elevation) ? 'from above' : null, rel: null };
  const L = (() => { const q = scenePos(sourceCoord, mode); return [q[0] - sp[0], q[1] - sp[1]]; })();
  if (Math.hypot(...L) < 1e-6) return { words: null, rel: null };
  const r = wrap(angleOf(L) - angleOf(viewOf(camCoord, sp)));
  const side = r > 0 ? 'right' : 'left';
  const a = Math.abs(r);
  let words;
  if (a < 22.5) words = 'from behind the subject, toward the camera';
  else if (a < 67.5) words = `from behind and to frame ${side} of the subject`;
  else if (a < 112.5) words = `from frame ${side}`;
  else if (a < 157.5) words = `from the front, frame ${side}`;
  else words = 'from the front, near the camera';
  const el = sourceCoord.elevation;
  if (el === 'high') words += ', from above';
  else if (el === 'overhead' || el === 'sky') words += ', high above';
  else if (el === 'low' || el === 'below') words += ', from low down';
  return { words, rel: r };
}
// Is a scene position inside the camera's horizontal field of view (in front of the camera)?
// The framed subject: the camera's target, else the thing at the focus, else the first entity (one rule for all).
export const framedIdOf = (A) => A.shot?.camera?.lookAtEntityId || (A.shot?.entities || []).find((s) => s.depthLayer === 'focus')?.entityId || A.scene?.entities?.[0]?.id;
export function inView(coord, camCoord, subject, hfov, margin = 15) {
  if (!coord?.bearing || !camCoord?.bearing || camCoord.bearing === 'centre') return null;
  const c = camPos(camCoord);
  const p = scenePos(coord);
  const d = [p[0] - c[0], p[1] - c[1]];
  if (Math.hypot(...d) < 1e-6) return false;
  return Math.abs(wrap(angleOf(d) - angleOf(viewOf(camCoord, subject ? scenePos(subject) : [0, 0])))) < hfov / 2 + margin;
}

// A prior scene map (a later shot of the same place), merged before the plan pass so the plan sees every source:
// the author's facts of this shot win; the earlier states persist (a lamp stays on, off-frame or not); contradictions
// by Astra's guess are said and the earlier state kept, never averaged (Codex x104 §2, x105).
export function mergePriorScene(A, prior) {
  const conflicts = [];
  if (!prior || typeof prior !== 'object') return conflicts;
  const env = prior.environment && typeof prior.environment === 'object' ? prior.environment : {};
  for (const k of ['insideOutside', 'placeType', 'scale', 'timeOfDay', 'weather', 'era']) if (A.scene.environment[k] == null && env[k] != null) A.scene.environment[k] = env[k];
  if (!A.scene.basis.from && prior.basis?.from) A.scene.basis = prior.basis;
  const ids = new Set([...A.scene.entities.map((e) => e.id), ...A.scene.emitters.map((m) => m.id)]);
  for (const pe of Array.isArray(prior.entities) ? prior.entities : []) {
    if (!pe?.id || ids.has(pe.id)) continue;
    A.scene.entities.push({ id: pe.id, kind: pick(pe.kind, KINDS, 'prop'), name: str(pe.name, 80) || pe.id, sceneCoord: coord(pe.sceneCoord), surfaceIds: [], referenceTags: [], refBox: null, refTag: null, anchor: str(pe.anchor, 80) || null, source: 'reference-observation', era: null });
    ids.add(pe.id);
  }
  const ents = new Set(A.scene.entities.map((e) => e.id));
  for (const pm of Array.isArray(prior.emitters) ? prior.emitters : []) {
    if (!pm?.id) continue;
    const here = A.scene.emitters.find((m) => m.id === pm.id);
    if (!here) {
      if (ids.has(pm.id)) continue;
      A.scene.emitters.push({ id: pm.id, entityId: pm.entityId && ents.has(pm.entityId) ? pm.entityId : null, kind: str(pm.kind, 40) || 'light', coordMode: pm.coordMode === 'incoming-direction' ? 'incoming-direction' : 'position', sceneCoord: coord(pm.sceneCoord), state: pm.state === 'off' ? 'off' : 'on', colour: str(pm.colour, 40) || null, hardness: pick(pm.hardness, ['hard', 'soft', 'mixed'], null), size: pick(pm.size, EMITTER_SIZES, 'small'), reach: null, source: 'reference-observation', anchor: str(pm.anchor, 80) || null });
      ids.add(pm.id);
    } else if (pm.state && here.state !== pm.state) {
      if (here.source === 'user-text') conflicts.push({ id: `scene-${pm.id}`, severity: 'override', note: `${here.kind}: ${pm.state} in the previous shot, ${here.state} here as the prompt says.` });
      else { conflicts.push({ id: `scene-${pm.id}`, severity: 'warning', note: `${here.kind} stays ${pm.state} as in the previous shot.` }); here.state = pm.state === 'off' ? 'off' : 'on'; }
    }
  }
  A.mergeConflicts = conflicts;
  return conflicts;
}

// ── Resolver ──────────────────────────────────────────────────────────────────────────────────────────────────────
// measured: { [entityId]: { behindM } } from the depth service (MoGe-2 on a place picture), when it ran.
export function resolveShot(analysis, plan, { look: rawLook = null, userText = '', family = 'seedance', measured = null, priorScene = null } = {}) {
  const A = analysis;
  const P = plan || REDUCED_PLAN;
  const look = cleanLook(rawLook) || {};
  const conflicts = [];
  const warnings = [];
  const cal = CALIBRATION[family] || CALIBRATION.seedance;
  const ents = new Map(A.scene.entities.map((e) => [e.id, e]));
  const shotOf = new Map(A.shot.entities.map((s) => [s.entityId, s]));
  const ems = new Map(A.scene.emitters.map((m) => [m.id, m]));

  if (priorScene) conflicts.push(...(A.mergeConflicts || []));
  const emitterEntity = new Map(A.scene.emitters.filter((m) => m.entityId).map((m) => [m.entityId, m]));

  // 1. Optics: the author's words > the panel > Auto.
  const typed = userOptics(userText);
  // The author's shot size: typed in English, or read by Astra from any language (source user-text).
  const typedShot = userShot(userText) || (A.shot.camera.shotSizeSource === 'user-text' ? A.shot.camera.shotSize : null);
  const panelShot = look.on !== false ? look.shot || null : null;
  if (typedShot && panelShot && typedShot !== panelShot) conflicts.push({ id: 'shot-size', severity: 'override', note: `The prompt says ${typedShot}, the camera panel ${panelShot}: the prompt's is used.` });
  const framedId = framedIdOf(A);
  const framed = ents.get(framedId);
  const person = framed.kind === 'person' || framed.kind === 'animal';
  const shot = typedShot || panelShot || A.shot.camera.shotSize || (person ? 'waist' : null);
  const crop = CROP[cameraOf(look.camera)?.id] || 1;
  const panelFocal = look.on !== false && Number(look.focal) > 0 ? Number(look.focal) : null;
  const panelN = look.on !== false ? APERTURES.find((a) => a.f === look.aperture)?.n || null : null;
  if (typed.focal && panelFocal && typed.focal !== panelFocal) conflicts.push({ id: 'focal', severity: 'override', note: `The prompt says ${typed.focal} mm, the camera panel ${panelFocal} mm: the prompt's is used.` });
  if (typed.n && panelN && typed.n !== panelN) conflicts.push({ id: 'aperture', severity: 'override', note: `The prompt says f/${typed.n}, the camera panel f/${panelN}: the prompt's is used.` });
  const f = typed.focal || panelFocal || (person ? AUTO_FOCAL[shot] || 50 : 50);
  let n = typed.n || panelN || null;
  const fieldH = person ? SHOT_HEIGHT_M[shot] : (A.shot.camera.fieldHeightM || 0.4);
  const D = focusDistanceMm({ f, crop, fieldH }); // camera → framed subject (mm)

  // 2. Where each thing is (mm from the camera) and whether it is in frame.
  const scale = A.scene.environment.scale || (A.scene.environment.insideOutside === 'exterior' ? 'street' : 'medium-room');
  const hfov = hfovDeg(f, crop);
  const camCoord = A.shot.camera.coord;
  const placeOf = (id, s) => {
    const m = measured?.[id];
    if (m && num(m.behindM) != null && id !== framedId) { const z = D + m.behindM * 1000; return { z: [Math.max(50, z - 150), z + 150], source: 'measured' }; }
    if (id === framedId) return { z: [D, D], source: 'frame' };
    const layer = s?.depthLayer || 'middle';
    if (layer === 'focus') { const r = s?.depthRangeM; return { z: r ? [D + r[0] * 1000, D + r[1] * 1000] : [D, D], source: r ? 'astra-inference' : 'frame' }; }
    if (layer === 'infinity') return { z: [INFINITY_M * 1000, INFINITY_M * 1000], source: 'prior' };
    if (FRONT.has(layer)) {
      const r = s?.depthRangeM || (layer === 'extreme-foreground' ? [0.05, Math.min(0.4, FRONT_PRIOR[scale][0] + 0.2)] : FRONT_PRIOR[scale]);
      const lo = Math.max(50, Math.min(r[0] * 1000, D - 100));
      const hi = Math.max(lo + 1, Math.min(r[1] * 1000, D - 50));
      return { z: [lo, hi], source: s?.depthRangeM ? 'astra-inference' : 'prior' };
    }
    const r = s?.depthRangeM || BEHIND[scale][layer] || BEHIND[scale].middle;
    return { z: [D + r[0] * 1000, D + r[1] * 1000], source: s?.depthRangeM ? 'astra-inference' : 'prior' };
  };
  const frameStateOf = (id, s) => {
    if (!s || s.presence === 'forbidden' || s.frameState === 'offFrame') return 'offFrame';
    // What the author wants seen is in frame even when Astra gave it no region (the saucer rim at the lens).
    if (s.presence === 'required') return 'visible';
    // "visible" or "unknown": in frame only with a place in the frame (never "visible where possible"); a light
    // fixture also has to sit inside the field of view by scene geometry when the camera's place is known.
    if (!s.screenRegion) return 'offFrame';
    // Any thing with a scene place (not only lamps) has to sit in front of the camera, inside its field of view.
    const em = emitterEntity.get(id);
    const where = em?.coordMode === 'position' && em?.sceneCoord?.bearing ? em.sceneCoord : ents.get(id)?.sceneCoord;
    if (inView(where, camCoord, framed.sceneCoord, hfov, 25) === false) return 'offFrame';
    // A light fixture whose place is not known (height only) is never put in the frame by a region the director chose:
    // that is an invented position (Codex x186); the author asks for it to be seen with presence "required".
    if (em && !(where?.bearing)) return 'offFrame';
    return 'visible';
  };
  const items = A.scene.entities.map((e) => {
    const s = shotOf.get(e.id) || null;
    const where = placeOf(e.id, s);
    return { e, s, z: where.z, zSource: where.source, state: e.id === framedId ? 'visible' : frameStateOf(e.id, s) };
  });
  // Nothing behind the subject left in frame (Astra gave the place no regions): the place's own things behind the
  // framed subject show — an empty background lets the model copy the whole place picture (7.12 dry run, café A).
  if (!items.some((x) => x.state === 'visible' && ['near', 'middle', 'far'].includes(x.s?.depthLayer))) {
    for (const x of items) if (x.s?.presence === 'allowed' && x.s?.frameState !== 'offFrame' && ['near', 'middle', 'far'].includes(x.s?.depthLayer) && !emitterEntity.has(x.e.id)) x.state = 'visible';
  }
  const byItem = new Map(items.map((x) => [x.e.id, x]));
  // The era (Phase 1: the panel's): a visible thing of another time is said.
  const era = look.on !== false ? look.era || null : null;
  // The era restyles (colour, clothes and setting in period style); it never removes anything. A thing of another
  // time that the author asked for stays without a word (a deliberate anachronism, Denis 7.12); one that came only
  // from a picture or Astra gets a note.
  if (era) for (const x of items) if (x.state === 'visible' && x.e.era && x.e.era !== era && x.e.source !== 'user-text') warnings.push({ id: `era-${x.e.id}`, note: `${x.e.name} is not of the chosen era (${era}); kept.` });

  // 3. Focus: its own target (not always the framed subject); deep only when physically possible.
  let mode = A.shot.focus.mode;
  if (mode === 'rack' || mode === 'track') { warnings.push({ id: 'focus-mode', note: `${mode} focus is Phase 2: focus stays on the first target.` }); mode = 'fixed'; }
  if (DEEP_RE.test(userText)) mode = 'deep';
  else if (mode === 'deep' && THIN_RE.test(userText)) mode = 'fixed';
  const wanted = A.shot.focus.chosenTargetId;
  const targetId = wanted && byItem.get(wanted)?.state === 'visible' ? wanted : framedId;
  if (wanted && wanted !== targetId) conflicts.push({ id: 'focus-target', severity: 'warning', note: `The focus target ${ents.get(wanted)?.name} is not in frame: the focus goes to ${framed.name}.` });
  const visible = items.filter((x) => x.state === 'visible');
  const mid = ([a, b]) => (a > 0 && b > 0 ? Math.sqrt(a * b) : (a + b) / 2);
  const worst = (F, list, nn) => Math.max(0, ...list.map((x) => Math.max(defocusShare({ f, n: nn, F, z: x.z[0], crop }), defocusShare({ f, n: nn, F, z: x.z[1], crop }))));
  const solve = (list, nn, lo, hi, steps = 200) => { let best = { F: D, w: Infinity }; for (let i = 0; i <= steps; i += 1) { const Fi = lo * (hi / lo) ** (i / steps); const w = worst(Fi, list, nn); if (w < best.w) best = { F: Fi, w }; } return best; };
  let F;
  let deepEnds = [];
  if (mode === 'deep') {
    // The author's deep focus over a panel aperture: the aperture closes (said); an aperture the author typed is kept.
    if (!typed.n && (!n || n < 8)) { if (n && n <= 2.8) conflicts.push({ id: 'deep-vs-aperture', severity: 'override', note: `Everything sharp is asked for; the camera panel has f/${n}: the aperture closes down for it.` }); n = Math.max(n || 0, 8); }
    // "Everything sharp" from the author: everything in frame; Astra's deep: the things that must read.
    const everything = DEEP_RE.test(userText);
    const required = visible.filter((x) => everything || ['critical', 'readable'].includes(x.s?.readability) || x.s?.presence === 'required' || [framedId, A.shot.focus.nearRequiredId, A.shot.focus.farRequiredId].includes(x.e.id));
    const zs = required.flatMap((x) => x.z).filter((z) => z < INFINITY_M * 1000);
    const lo = Math.max(100, Math.min(...zs, D));
    // Closing down further is allowed only when the author typed no aperture (Auto optics may change; Codex x104).
    let best;
    for (const nn of typed.n ? [n] : [...new Set([n, 11, 16].filter((x) => x >= n))]) {
      best = solve(required, nn, lo, Math.max(...zs, D, hyperfocalMm({ f, n: nn, crop })));
      n = nn;
      if (['sharp', 'slight'].includes(levelOf(best.w))) break;
    }
    F = best.F;
    if (!['sharp', 'slight'].includes(levelOf(best.w))) { conflicts.push({ id: 'deep-impossible', severity: 'hard', note: 'Everything sharp is not possible with these optics and distances: the nearest and farthest things stay soft.' }); mode = 'deep-partial'; }
    const order = required.slice().sort((a, b) => mid(a.z) - mid(b.z));
    deepEnds = [byItem.get(A.shot.focus.nearRequiredId) || order[0], byItem.get(A.shot.focus.farRequiredId) || order[order.length - 1]].filter((x) => x && x.state === 'visible');
  } else {
    const t = byItem.get(targetId);
    F = mid(t.z) || D;
    // Things that must be sharp (the author's "the glass in front and her both in focus") are focus targets too.
    const extraIds = new Set([...A.shot.focus.extraTargetIds, ...visible.filter((x) => x.s?.readability === 'critical' && x.e.id !== targetId && !emitterEntity.has(x.e.id)).map((x) => x.e.id)]);
    const extra = [...extraIds].map((id) => byItem.get(id)).filter((x) => x && x.state === 'visible');
    if (extra.length && n) {
      const list = [t, ...extra];
      const zs = list.flatMap((x) => x.z);
      const best = solve(list, n, Math.min(...zs), Math.max(...zs), 120);
      F = best.F;
      if (!['sharp', 'slight'].includes(levelOf(best.w))) conflicts.push({ id: 'two-targets', severity: 'warning', note: 'The focus targets are too far apart to be sharp together at this aperture.' });
    }
  }
  const focusTargets = new Set(mode === 'fixed' ? [targetId] : []);
  for (const x of items) {
    if (x.state !== 'visible' || !n) { x.level = x.state === 'visible' && focusTargets.has(x.e.id) ? 'sharp' : null; x.request = x.level; x.mixed = false; continue; }
    x.level = focusTargets.has(x.e.id) && x.e.id === targetId ? 'sharp' : levelOf(defocusShare({ f, n, F, z: mid(x.z), crop }));
    x.mixed = x.z[0] < F && x.z[1] > F && x.z[0] !== x.z[1] && x.e.id !== targetId;
    x.request = cal[x.level];
    const want = x.s?.readability;
    if (want === 'must-be-soft' && LEVEL_RANK[x.level] < 2) conflicts.push({ id: `soft-${x.e.id}`, severity: 'warning', note: `${x.e.name} should be soft but is ${x.level} at this focus.` });
    if ((want === 'critical' || want === 'readable') && LEVEL_RANK[x.level] >= 2) conflicts.push({ id: `readable-${x.e.id}`, severity: 'warning', note: `${x.e.name} should stay readable but is ${x.level} at this focus.` });
  }

  // 4. Light: how a source looks (its layer) and what its light does (contributions) apart; paths checked.
  const onlyLight = ONLY_LIGHT_RE.test(userText) || P.availableLightOnly;
  // A surface is an entity id, one of its surfaces, or a word of an entity's name ("tabletop", "the table").
  const surfaces = new Set(A.scene.entities.flatMap((e) => [e.id, ...e.surfaceIds, ...e.surfaceIds.map((x) => `${e.id}.${x}`), ...e.name.toLowerCase().split(/\W+/).filter((w) => w.length > 3)]).map((x) => String(x).toLowerCase()));
  const contributions = [];
  for (const c of P.contributions) {
    const em = c.emitterId ? ems.get(c.emitterId) : null;
    const mot = c.motivationEmitterId ? ems.get(c.motivationEmitterId) : null;
    const drop = (why) => warnings.push({ id: `contribution-${c.id}`, note: `${c.kind} light dropped: ${why}.` });
    if (c.createsEmitter) { drop('it would add a light source the scene does not have'); continue; }
    if (c.kind === 'creative-unseen') {
      if (onlyLight) { drop('the author asked for the available light only'); continue; }
      // An added film light: repeats an existing source, or — where the style allows it — an unmotivated accent
      // (a backlight, a touch of fill for the mood; Denis 7.12) with its own direction. Never a visible fixture.
      if (mot && mot.state === 'off') { drop('its source is off'); continue; }
      if (!mot && (!c.sceneDirection?.bearing || /documentary/.test(P.styles.join(' ')))) { drop('an added light without a source needs a direction and a style that allows it'); continue; }
    }
    if (['direct', 'bounce', 'specular'].includes(c.kind)) {
      if (!em) { drop('no such source in the scene'); continue; }
      if (em.state === 'off') { drop('its source is off'); continue; }
    }
    if ((c.kind === 'bounce' || c.kind === 'specular') && !c.pathSurfaceIds.some((sid) => String(sid).toLowerCase().split(/[\s.]+/).some((w) => surfaces.has(w)))) { drop('it needs a surface of the scene to come off'); continue; }
    if (c.kind === 'atmospheric' && P.atmosphere.policy === 'none') { drop('nothing in the place makes haze'); continue; }
    if (c.kind === 'subtractive' && onlyLight && !c.targetResults.length) { drop('nothing to darken'); continue; }
    const src = em || mot;
    // An added light repeats its source: its direction and colour (Codex x105).
    // A direct light or a reflection comes from its own source: the department's own direction never moves a real
    // source (Codex x171).
    const dirCoord = c.kind === 'creative-unseen' && c.sceneDirection?.bearing ? c.sceneDirection : c.kind === 'creative-unseen' && mot ? mot.sceneCoord : ['direct', 'specular'].includes(c.kind) && em ? em.sceneCoord : (c.sceneDirection || src?.sceneCoord || null);
    const fd = frameDirection(dirCoord, camCoord, { subject: framed.sceneCoord, mode: c.kind === 'creative-unseen' && c.sceneDirection?.bearing ? 'position' : src?.coordMode || 'position' });
    if (c.kind === 'creative-unseen' && mot && !c.colour) c.colour = mot.colour;
    // A rim or edge needs light from behind; a front light cannot make one (R180, Codex x105).
    c.targetResults = c.targetResults.filter((t) => {
      // A reflection or glint needs its surface in the frame (Denis 9.12: reflections in glass only when the glass is seen).
      if (c.kind === 'specular' || /\b(?:reflect\w*|glint\w*|gleam\w*|sheen|specular)\b/i.test(t.effect)) {
        const tx = byItem.get(t.entityId);
        if (!tx || tx.state !== 'visible') { warnings.push({ id: `spec-${c.id}`, note: `"${t.effect}" is on something this shot does not show: dropped.` }); return false; }
      }
      const rim = /\b(?:rim|halo|backlit|back-lit|backlight)\b|\b(?:thin|bright|glowing|warm|cool|golden) (?:edge|outline|line)\b|\bedge (?:of|along|around) (?:her|his|their|the) (?:hair|head|shoulders?)\b/i.test(t.effect);
      const ok = !rim || fd.rel == null || Math.abs(fd.rel) < 100;
      if (!ok) warnings.push({ id: `rim-${c.id}`, note: `"${t.effect}" needs light from behind; this light comes ${fd.words}: dropped.` });
      return ok;
    });
    contributions.push({ ...c, frameDirection: fd.words, src });
  }

  // 5. Writer view: words only; nothing out of frame; no room anchors.
  // The place itself is never out of frame: every shot is inside it (its object only names where we are).
  const offNames = items.filter((x) => x.state !== 'visible' && x.e.id !== A.scene.environment.placeObjectId).map((x) => x.e.name.toLowerCase());
  const anchors = [...A.scene.entities.map((e) => e.anchor), ...A.scene.emitters.map((m) => m.anchor)].filter(Boolean).map((a) => a.toLowerCase());
  // A quiet thing by its whole name ("lamplight" is not "the lamp"; "the bar" is found; Codex x121).
  const wholeName = (s, nm) => { const w = nm.replace(/^(?:the|a|an) /, ''); return w.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}])${esc(w)}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu').test(s); };
  const leak = (t) => { const s = String(t || '').toLowerCase(); return offNames.find((nm) => nm.length > 3 && s.includes(nm)) || quietNames.find((nm) => wholeName(s, nm)) || anchors.find((a) => a.length > 4 && s.includes(a)) || null; };
  // What the subject stands, sits or leans on (the path, the floor, the table under the hands) is where she is, not a
  // thing named behind her (PARK v46, 8.12: the gravel path switched the wash off and the park came out sharp).
  const supportId = A.shot.supportEntityId || null;
  // A surface in contact with the subject counts too (the path she stands on came with a 12 m prior depth, v48).
  const isSupport = (x) => (x.e.id === supportId && x.e.id !== framedId) || (x.e.kind === 'surface' && (x.e.sceneCoord?.radius === 'contact' || x.z[0] <= F * 1.15));
  // A thing of the place picture the author did not name is never listed (Codex x119: a named counter went with copies
  // of the picture, 68 % against 17 %; a list of the place's things rebuilds the picture, 12.56). The picture shows it
  // anyway; the shot says the place as a whole. The subject's support and things in front of the focus stay.
  const placeRefs = A.scene.references.filter((r) => r.role === 'place' || r.role === 'background-piece');
  const authorWords = `${userText} ${A.facts.map((x) => `${x.original} ${x.normalized}`).join(' ')}`.toLowerCase();
  // The author named it: its own provenance, else its head noun as a whole word in the author's text (Unicode, with
  // plural endings; "bar" is not "bartender"; aliases too) — Codex x120.
  const authorNames = (e) => ['user-text', 'task-lock'].includes(e.source) || [e.name, ...(e.aliases || [])].some((nm) => {
    const raw = String(nm).toLowerCase().replace(/^(?:the|a|an) /, '').split(' ').pop();
    const stems = [...new Set([raw, raw.replace(/(?<!s)s$/, ''), raw.replace(/es$/, ''), raw.replace(/ies$/, 'y'), raw.replace(/ves$/, 'f')])].filter((w) => w.length > 2);
    return stems.some((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu').test(authorWords));
  });
  // From the place picture only: tied to a place picture by tag or by the picture's own list; a bare "seen on a
  // picture" counts only when every picture that shows things is a place picture (Codex x120).
  const placeTagSet = new Set(placeRefs.map((r) => String(r.tag).toLowerCase()));
  const thingPics = A.scene.references.filter((r) => !['character', 'wardrobe', 'style'].includes(r.role));
  const onlyPlacePics = thingPics.length > 0 && thingPics.every((r) => r.role === 'place' || r.role === 'background-piece');
  const fromPicture = (e) => placeTagSet.has(String(e.refTag || '').toLowerCase()) || (e.referenceTags || []).some((t) => placeTagSet.has(String(t).toLowerCase())) || placeRefs.some((r) => (r.entityIds || []).includes(e.id)) || (onlyPlacePics && e.source === 'reference-observation');
  const quiet = (x) => placeRefs.length > 0 && !mode.startsWith('deep') && x.z[1] >= F && fromPicture(x.e) && !authorNames(x.e) && !isSupport(x);
  const quietNames = visible.filter(quiet).map((x) => x.e.name.toLowerCase());
  const layers = [];
  for (const x of visible.slice().sort((a, b) => mid(a.z) - mid(b.z))) {
    if (x.e.id === framedId || x.e.id === targetId || emitterEntity.has(x.e.id)) continue;
    const front = x.z[1] < F;
    // A quiet thing at the focus is not listed; behind the focus it is part of the place said by its colours.
    if (quiet(x) && x.z[0] <= F) continue;
    const where = front ? 'in front of the focus, between it and the camera' : x.z[0] > F ? 'behind the focus' : 'at the focus';
    // The place itself is the background wash, never a named thing (1f9585a): its being required (it is never out of
    // frame) must not turn it into a readable layer that the night plan cannot replace (Gate 1b E: the kitchen came back
    // as "unreadable shapes of its own colours" in all four clips and the background rose by 2-4 EV).
    const placeItself = Boolean(A.scene.environment.placeObjectId) && x.e.id === A.scene.environment.placeObjectId;
    const named = !front && !quiet(x) && !placeItself && x.s?.presence === 'required' && LEVEL_RANK[x.request] >= 3;
    // With one focus plane only the focus target is called sharp; other things at the focus read clearly (12.44:
    // "the shirt and the cup are sharp" went with a sharper background).
    // A second target the author wants sharp (extraTargetIds, critical) keeps its word (Codex x112).
    const wantedSharp = A.shot.focus.extraTargetIds.includes(x.e.id) || x.s?.readability === 'critical';
    const atFocusWord = !front && !wantedSharp && x.z[0] <= F && x.request === 'sharp' && !mode.startsWith('deep') ? 'clearly readable' : null;
    // "Beyond the focal plane" only for a wash fully behind the focus; a heavy blur crossing the focus is named (Codex x114).
    const behindAll = !front && x.z[0] > F;
    const looks = x.request ? atFocusWord || (front ? FRONT_WORDS : named || (!behindAll && LEVEL_RANK[x.request] >= 3) ? NAMED_WORDS : LAYER_WORDS)[x.request] : null;
    // A person or an animal at the lens is said in Subject too, with its visible part and size, and it stays in the
    // frame for the whole clip; such a layer is never merged with others.
    // Only one the author wants seen (presence required), never a person Astra found on a place picture (Codex x111).
    const alive = front && ['person', 'animal'].includes(x.e.kind) && x.s?.presence === 'required';
    const extra = front ? { ...(x.s?.visiblePart ? { visiblePart: x.s.visiblePart } : {}), ...(shareWords(x.s?.frameShare) ? { share: shareWords(x.s.frameShare) } : {}), ...(x.s?.faceOrientation ? { facing: x.s.faceOrientation } : {}), ...(alive ? { alive: true } : {}) } : {};
    // (Its anchor at or in front of the focus is left as it is here — a deep-focus or day shot may want it readable; the
    // night plan makes it the wash in crew.js placeAsWash, Codex x167/x168.)
    const byColour = !front && !named && x.z[0] > F && (LEVEL_RANK[x.request] >= 3 || quiet(x));
    const last = layers[layers.length - 1];
    // Merged only with the same place in the frame (a wash is one wash wherever it is) and nothing of its own.
    const sameSpot = byColour ? last?.byColour : (last?.region || null) === (x.s?.screenRegion || null);
    if (last && sameSpot && !alive && !last.alive && !Object.keys(extra).length && last.where === where && last.looks === looks && !x.mixed && !last.note) last.names.push(x.e.name);
    else layers.push({ names: [x.e.name], where, ...(x.s?.screenRegion ? { region: x.s.screenRegion } : {}), looks, ...extra, ...(byColour ? { byColour: true, part: `the ${A.scene.environment.placeType || 'place'}` } : {}), ...(x.mixed ? { note: 'it crosses the focus: the part at the focus is sharp, its nearer and farther parts soften' } : {}) });
  }
  const visibleEmitters = [];
  for (const m of A.scene.emitters) {
    const x = m.entityId ? byItem.get(m.entityId) : null;
    if (!x || x.state !== 'visible') continue;
    // A lamp of the place picture is not placed in the frame (a guard may still allow it to glow; Codex x120).
    if (quiet(x)) continue;
    const big = ['area', 'extended'].includes(m.size);
    visibleEmitters.push({ name: x.e.name, region: x.s?.screenRegion || null, where: x.z[1] < F ? 'in front of the focus' : x.z[0] > F ? 'behind the focus' : 'at the focus', looks: m.state === 'off' ? 'switched off, not glowing' : (big ? EMITTER_WORDS.area : EMITTER_WORDS.small)[x.request || 'sharp'] });
  }
  // Every source's place in this shot (spec step 2): computed from the same geometry, kept with the source's id for the
  // inventory; the writer's prose is unchanged. Quiet and behind-the-focus sources are physically in the frame.
  const sourceShots = {};
  for (const m of A.scene.emitters) {
    const x = m.entityId ? byItem.get(m.entityId) : null;
    if (!m.entityId) { sourceShots[m.id] = { visible: false, disposition: 'hidden', frameRegion: null, depthRelation: null, visibilityBasis: 'result-only (no fixture)' }; continue; }
    if (!x || x.state !== 'visible') { sourceShots[m.id] = { visible: false, disposition: 'hidden', frameRegion: null, depthRelation: null, visibilityBasis: 'computed geometry' }; continue; }
    const depthRelation = x.z[1] < F ? 'in_front_of_focus' : x.z[0] > F ? 'behind_focus' : 'at_focus';
    sourceShots[m.id] = { visible: true, disposition: quiet(x) ? 'quiet' : depthRelation === 'behind_focus' ? 'behind_focus' : 'visible', frameRegion: x.s?.screenRegion || null, depthRelation, visibilityBasis: 'computed geometry' };
  }
  const targetName = byItem.get(targetId).e.name;
  const surface = targetId === A.shot.focus.chosenTargetId && A.shot.focus.targetSurfaceId ? `, especially the ${A.shot.focus.targetSurfaceId}` : '';
  const behind = visible.filter((x) => x.z[0] > F && x.request && !emitterEntity.has(x.e.id)).map((x) => x.request);
  const allStrong = behind.length && behind.every((r) => LEVEL_RANK[r] >= 3);
  // Things the author named behind the focus stay recognisable shapes: "everything dissolves" would erase them (R180).
  // The place itself (its walls and surroundings, named like the place) is the background, never a named thing that
  // must stay readable: the author naming the place does not stop it dissolving behind the subject (dry run 9.12, E).
  const isPlaceItself = (x) => Boolean(A.scene.environment.placeObjectId) && x.e.id === A.scene.environment.placeObjectId;
  const namedBehind = visible.some((x) => x.z[0] > F && x.s?.presence === 'required' && !emitterEntity.has(x.e.id) && !isSupport(x) && !quiet(x) && !isPlaceItself(x));
  // A visible light behind that stays readable would contradict 'everything behind … details unreadable' (Codex x116).
  const lightsBehindSoft = visible.filter((x) => x.z[0] > F && x.request && emitterEntity.has(x.e.id)).every((x) => LEVEL_RANK[x.request] >= 3);
  let focusSentence;
  if (mode === 'deep') {
    const names = [...new Set(deepEnds.map((x) => x.e.name).concat(targetName))];
    focusSentence = `Deep focus: ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]} all stay sharp.`;
  } else if (mode === 'deep-partial') focusSentence = `Focus holds ${targetName}; the nearest and farthest things are only slightly soft.`;
  else if (n) focusSentence = `${n <= 2 ? 'Aperture wide open, thin focus' : n <= 4 ? 'Shallow focus' : 'Natural depth of field'}: ${targetName} is sharp${surface}${allStrong ? (namedBehind ? (lightsBehindSoft ? `; everything behind ${targetName} ${NAMED_FOCUS}` : '; background details unreadable') : `; everything behind ${targetName} ${WASH_FOCUS}`) : ''}.`;
  else focusSentence = `${targetName[0].toUpperCase()}${targetName.slice(1)} is in sharp focus${surface}.`;
  const userTimeOrLight = A.facts.some((x) => x.block === 'light') || /\b(?:night|evening|dusk|dawn|morning|noon|midday|afternoon|sunset|sunrise|golden hour)\b/i.test(userText);
  // The camera looks at the place from the other side of its picture (a reverse): more than 110° between the views.
  // Only with a known camera place and a picture view that is a real direction (Codex x111): null = cannot tell.
  const framedPos = scenePos(framed.sceneCoord);
  const camKnown = !!camCoord?.bearing && camCoord.bearing !== 'centre';
  const turnedFrom = (r) => {
    // Astra's own answer first (it left the picture's view coordinates empty in the 12.40 dry run, R180).
    if (r.shotView) return r.shotView === 'reverse';
    if (!camKnown || !r.view?.from?.bearing || r.view.from.bearing === 'centre' || !r.view.lookAt || r.view.lookAt === r.view.from.bearing) return null;
    const a = scenePos(r.view.from); const b = scenePos({ bearing: r.view.lookAt, radius: 'far' });
    const pv = [b[0] - a[0], b[1] - a[1]];
    if (Math.hypot(...pv) < 1e-6) return null;
    return Math.abs(wrap(angleOf(viewOf(camCoord, framedPos)) - angleOf(pv))) > 110;
  };
  // Reverse for the shot only when every place picture with a view is turned (none taken this way).
  const placeViews = A.scene.references.filter((r) => r.role === 'place').map(turnedFrom).filter((t) => t !== null);
  const turned = placeViews.length > 0 && placeViews.every(Boolean);
  // The author asked for the picture's layout or view: never reduced (Codex x111).
  const authorAsks = (tag) => A.facts.some((x) => tagRe(tag, 'iu').test(`${x.original} ${x.normalized}`.toLowerCase()) && /\b(?:layout|arrangement|same (?:view|angle)|this (?:view|angle)|as (?:in|on) the picture)\b/i.test(`${x.original} ${x.normalized}`));
  // A contribution is kept only as a material or colour that names no thing of the scene (no "window colours").
  const thingNouns = new Set(A.scene.entities.filter((e) => e.kind !== 'surface').map((e) => e.name.toLowerCase().split(' ').pop().replace(/s$/, '')));
  // Each place or background picture on its own (a background built from several pictures, Denis 8.12): it is the
  // out-of-focus background when everything of it behind the focus is strongly soft. Things of it the author asked
  // for stay named in Framing as soft shapes; the picture's job does not change for them.
  const washPlace = (r) => {
    if (!allStrong || mode.startsWith('deep')) return false;
    // Its things behind the focus are the background; its table in front or a lamp in frame are their own layers and
    // lights, named anyway (the tested 12.44 scene had both).
    const own = items.filter((x) => x.state === 'visible' && x.e.id !== framedId && x.z[0] > F && !emitterEntity.has(x.e.id) && (r.entityIds.includes(x.e.id) || x.e.referenceTags.includes(r.tag) || x.e.refTag === r.tag));
    if (own.some((x) => x.s?.readability === 'critical' || LEVEL_RANK[x.request] < 3)) return false;
    return true;
  };
  const lookOnly = (c) => MATERIAL_RE.test(c) && !c.toLowerCase().split(/[^a-z]+/).some((w) => thingNouns.has(w.replace(/s$/, '')));
  const references = A.scene.references.map((r) => {
    if (r.role === 'place' || r.role === 'background-piece') {
      // The picture's own depth of field and edge sharpness are never taken (ByteDance: an environment picture defines its
      // depth of field; 12.47). Also when the wash is off — a reverse, a named thing or a readable counter (R180/R45, 8.12).
      const ex = new Set([...r.excludes, 'its people', 'its camera angle', mode.startsWith('deep') ? 'its depth of field' : PICTURE_DOF]);
      if (userTimeOrLight) ex.add('its light and time of day');
      let contributes = r.contributes.length ? r.contributes : ['layout', 'materials', 'colours'];
      // A reverse: the picture gives materials and colours, not the layout that would come back on the wrong side
      // (12.40). Never for a washed background alone: the café became another café (12.41, A).
      const rev = r.role === 'place' && turnedFrom(r) === true;
      const onlyLook = rev && !authorAsks(r.tag);
      if (onlyLook) {
        const kept = contributes.filter(lookOnly);
        contributes = kept.length ? [...kept, ...(kept.some((c) => /colou?r/i.test(c)) ? [] : ['colours'])] : ['materials', 'colours'];
        ex.add('its layout');
        if (rev) ex.add('what its own camera sees');
      }
      // The place behind a soft background, seen the way its picture was taken: the picture is the out-of-focus
      // background, never a list of its things (a list drew them sharp: 3.7 px against 6.7 px, place kept 3/3, 12.44).
      // One wording for any place (no place names from the model: the same sentence everywhere, 8.12).
      // (8.12, 12.61: "only as a three-dimensional place" without these words made the café sharper and rebuilt it in
      // 3 of 12 clips — back to this tested line.)
      if (!rev && washPlace(r)) {
        // The writer names what the picture is from the scene ("the café", "the oak tree"); the job after the colon is fixed.
        // The picture's own depth of field is excluded in so many words (ByteDance: an environment picture defines its
        // depth of field; 12.47).
        // The author asked for the picture's view or layout: its viewpoint and composition are not refused (Codex x114).
        const keepsView = authorAsks(r.tag);
        const job = r.role === 'place'
          ? `it keeps its layout, materials and colours, but in this shot it is the out-of-focus background. Do not take its ${keepsView ? '' : 'camera viewpoint, composition, '}depth of field or edge sharpness; re-render it behind the focal plane.`
          : 'it keeps its shape, materials and colours, but in this shot it is out of focus. Do not take its depth of field or edge sharpness; re-render it behind the focal plane.';
        return { tag: r.tag, role: r.role, asBackground: `${job}${userTimeOrLight ? ' Its light and time of day come from this shot.' : ''}`, asBackgroundJob: job, ...(r.placement ? { placement: r.placement } : {}) };
      }
      return { tag: r.tag, role: r.role, contributes, excludes: [...ex], ...(r.placement ? { placement: r.placement } : {}) };
    }
    return { tag: r.tag, role: r.role, contributes: r.contributes, excludes: r.excludes };
  });
  const lightingResults = [];
  // The contributions that survive into the shot (with their source ids) — what the contract binds (Codex x136).
  const retainedContributions = [];
  const keyResults = [];
  for (const c of contributions) {
    const x = c.src?.entityId ? byItem.get(c.src.entityId) : null;
    const placedSrc = c.src?.placementId || (c.emitterId && A.scene.emitters.find((m) => m.id === c.emitterId)?.placementId);
    const results = c.targetResults.map((t) => t.effect).filter((r) => { const l = leak(r); if (l) warnings.push({ id: 'leak', note: `A light result named something out of frame (${l}); dropped.` }); return !l; })
      // A source the director placed has its own linked sentence (where it is, its light on the face, its side): its
      // results never name a side of their own (Denis 10.12, Codex x206 #2).
      .filter((r) => { if (!placedSrc || !SIDED_RESULT.test(r)) return true; warnings.push({ id: 'linked-side', note: 'A result of a placed light named a side of its own; dropped (the linked sentence says the side).' }); return false; });
    if (!results.length) continue;
    retainedContributions.push({ id: c.id, kind: c.kind, emitterId: c.emitterId || null, motivationEmitterId: c.motivationEmitterId || null });
    // The key is a light that gives light (a deeper shadow labelled "key" is not the key light — 9.12 dry run).
    if (c.role === 'key' && !['subtractive', 'specular'].includes(c.kind)) keyResults.push(results);
    // ... and is written without a direction of its own ("from the front, frame left" read as a frontal wash, Codex x201).
    if (placedSrc) { lightingResults.push({ hardness: c.hardness || c.src?.hardness || null, colour: c.colour || c.src?.colour || null, linked: true, results }); continue; }
    lightingResults.push({ direction: c.frameDirection, hardness: c.hardness || c.src?.hardness || null, colour: c.colour || c.src?.colour || null, ...(x?.state === 'visible' && !quiet(x) ? { from: x.e.name } : {}), results });
  }
  const factsFor = (blocks) => A.facts.filter((x) => blocks.includes(x.block)).map((x) => (x.verbatim ? x.original : x.normalized || x.original));
  // Perspective in words when the focal length was chosen (text or panel), Seedance only (controls 4.12: the words
  // moved it, mm did nothing; Kling's field of view does not follow focal words). 35–50 mm add nothing (8.12: the
  // panel's line never reached a written prompt — the writer's own Framing replaced it).
  // Not with an explicit shot size or a camera move (the same rule as the engine's own line, Codex x81, x116); the face
  // guard only when a person is framed (it could invite a face into a product shot).
  const chosenFocal = typed.focal || panelFocal;
  const moving = look.move && look.move !== 'static';
  const pKey = family === 'seedance' && chosenFocal && !typedShot && !panelShot && !moving ? perspectiveOf(chosenFocal) : null;
  const perspective = pKey ? (person ? SEEDANCE_PERSPECTIVE[pKey] : SEEDANCE_PERSPECTIVE[pKey].replace(/\s*Faces and hands keep natural proportions\.$/, '')) : null;
  // Where the sun comes from as the camera sees it (day schemes: a sun from behind gives the edge of light; 12.59).
  const sun = A.scene.emitters.find((m) => m.state === 'on' && /\bsun(?:light)?\b/i.test(m.kind || ''));
  const sunRel = sun ? frameDirection(sun.sceneCoord, camCoord, { subject: framed.sceneCoord, mode: sun.coordMode }).rel : null;
  const sunFrom = sunRel == null ? null : Math.abs(sunRel) < 67.5 ? 'behind' : Math.abs(sunRel) < 112.5 ? 'side' : 'front';
  const writerView = {
    version: 'writer-view/2', modelFamily: family,
    subject: factsFor(['subject']), action: factsFor(['action', 'dialogue']), references: references.map(({ asBackgroundJob, ...x }) => x),
    place: { type: A.scene.environment.placeType, insideOutside: A.scene.environment.insideOutside, timeOfDay: A.scene.environment.timeOfDay, weather: A.scene.environment.weather, ...(sunFrom ? { sunFrom } : {}) },
    sceneFacts: factsFor(['scene']),
    // The author's own light, framing and camera words: written even when the light plan failed (Codex x105).
    authorLight: factsFor(['light']), authorFraming: factsFor(['framing', 'camera', 'focus']),
    frame: { shot, edges: shot && person ? shotFraming(shot, family) : null, ...(perspective ? { perspective } : {}), height: A.shot.camera.height, angle: A.shot.camera.angle, behavior: A.shot.camera.behavior, framedSubject: framed.name, region: shotOf.get(framedId)?.screenRegion || null, ...(turned ? { turned: true } : {}) },
    focus: { target: targetName, mode: mode.startsWith('deep') ? 'deep' : 'fixed', sentence: focusSentence },
    layers, visibleEmitters, lightingResults,
    atmosphere: P.atmosphere.policy !== 'none' ? P.atmosphere.result || P.atmosphere.policy : null,
    style: { parameters: Object.fromEntries(Object.entries(P.styleParameters).map(([k, v]) => [k, v.value])), colourRelationship: P.colourRelationship, facts: factsFor(['style']) },
    sound: factsFor(['sound']), keep: factsFor(['keep']),
  };
  const sceneMap = {
    version: 'scene-map/1', environment: A.scene.environment, basis: A.scene.basis,
    emitters: A.scene.emitters.map((m) => ({ id: m.id, kind: m.kind, entityId: m.entityId, sceneCoord: m.sceneCoord, coordMode: m.coordMode, state: m.state, colour: m.colour, hardness: m.hardness, size: m.size, anchor: m.anchor })),
    entities: A.scene.entities.filter((e) => e.kind !== 'person').map((e) => ({ id: e.id, name: e.name, kind: e.kind, sceneCoord: e.sceneCoord, anchor: e.anchor })),
  };
  return {
    sourceShots, retainedContributions,
    status: 'resolved', writerView, sceneMap, conflicts, warnings, lightScheme: P.lightScheme,
    // Whether the shot size was the author's or the panel's (headroom for a shown lamp never changes it, Codex x224).
    shotLocked: Boolean(typedShot || panelShot),
    check: { facts: A.facts.filter((x) => x.required), allFacts: A.facts, offNames, anchors, focusSentence, ...(perspective ? { perspective } : {}),
      layerNames: layers.filter((l) => !l.byColour).map((l) => l.names[0]), referenceJobs: references.filter((x) => x.asBackgroundJob).map((x) => x.asBackgroundJob), placeTags: references.filter((x) => x.role === 'place' || x.role === 'background-piece').map((x) => x.tag), emitterNames: visibleEmitters.map((e) => e.name), quietNames, lightResults: lightingResults.flatMap((l) => l.results), keyResults },
    debug: { f, n, crop, shot, framed: framedId, target: targetId, F: Math.round(F), D: Math.round(D), scale, mode, hfov: Math.round(hfov),
      items: items.map((x) => ({ id: x.e.id, z: x.z.map(Math.round), zSource: x.zSource, state: x.state, region: x.s?.screenRegion || null, level: x.level, request: x.request, mixed: x.mixed })),
      contributions: contributions.map((c) => ({ id: c.id, kind: c.kind, dir: c.frameDirection })) },
  };
}

// ── Validator for the written prompt ──────────────────────────────────────────────────────────────────────────────
export const EQUIPMENT = ['softbox', 'soft box', 'reflector', 'bounce card', 'bounce board', 'foamcore', 'foam board', 'polyboard', 'silk', 'scrim', 'diffusion frame', 'flag', 'cutter', 'negative fill', 'key light', 'fill light', 'rim light', 'lighting rig', 'led panel', 'fresnel', 'hmi', 'c-stand', 'beauty dish', 'barn doors', 'light stand'];
const esc = (w) => w.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&'); // no '-': an invalid escape in u-mode ("left-hand trees" broke PARK, 9.12)
// A whole @tag only: @image2 is not @image20 or @image2_b (Codex x120).
export const tagRe = (t, flags = 'giu') => new RegExp(`(?<![\\p{L}\\p{N}_@])${esc((String(t).startsWith('@') ? String(t) : `@${t}`).toLowerCase())}(?![\\p{L}\\p{N}_])`, flags);
export function validateWritten(prompt, resolved, { tags = [] } = {}) {
  const errors = [];
  const text = String(prompt || '');
  // Dialogue {…} and on-screen text 【…】 are the author's words: not checked for equipment.
  const prose = text.replace(/\{[^}]*\}/g, ' ').replace(/【[^】]*】/g, ' ').toLowerCase();
  for (const w of EQUIPMENT) if (new RegExp(`(^|[^a-z])${esc(w)}s?([^a-z]|$)`).test(prose)) errors.push(`equipment word "${w}"`);
  if (/\b\d{2,3}\s?mm\b|\bf\s?\/\s?\d/i.test(text)) errors.push('a millimetre or f-number');
  // A thing out of frame may still be named where the author named it ("soft window light from frame left"); an
  // anchor the author wrote ("people across the street") is theirs too (7.12 dry run).
  const authorText = resolved.check.facts.concat(resolved.check.allFacts || []).map((f) => `${f.original} ${f.normalized}`).join(' ').toLowerCase();
  // The source guard says where each glowing source is (Codex x230 P1): its anchor there, once, is ours, not a leak.
  const protectedText = (resolved.check.lightPlan || []).join(' \n ').toLowerCase();
  const count = (t, a) => t.split(a).length - 1;
  for (const a of resolved.check.anchors) if (a.length > 4 && prose.includes(a) && !authorText.includes(a) && count(prose, a) > count(protectedText, a)) errors.push(`where something out of frame stands ("${a}")`);
  for (const nm of resolved.check.offNames) if (nm.length > 3 && prose.includes(nm) && !authorText.includes(nm.replace(/^the /, ''))) errors.push(`"${nm}" is out of frame`);
  const lower = text.toLowerCase();
  for (const t of tags) if (!tagRe(t, 'iu').test(lower)) errors.push(`tag @${t} missing`);
  // The place picture's tag exactly once, in its References line; afterwards the place by its name (Codex x119, x120).
  for (const t of resolved.check.placeTags || []) {
    const tg = String(t).startsWith('@') ? String(t) : `@${t}`;
    const nTag = (prose.match(tagRe(tg)) || []).length; // not in dialogue or on-screen text
    const refLines = lower.split('\n').filter((l) => /^\s*references\s*:/.test(l));
    if (nTag > 1) errors.push(`place tag ${tg} is written ${nTag} times (once, in References)`);
    else if (nTag === 1 && !refLines.some((l) => tagRe(tg, 'iu').test(l))) errors.push(`place tag ${tg} is not in the References line`);
  }
  // The view's own content has to be there: the focus sentence, every layer, every visible source, most light results.
  const words = text.split(/\s+/).filter(Boolean).length;
  // Seedance takes up to about 1,000 English words (official guide, API3: longer prompts scatter). Our own hard limit is
  // 500 (Denis 9.12: 330 refused valid prompts); over 350 is only noted (the tested 12.59 prompts are about 300).
  if (words < 50 || words > 500) errors.push(words > 500 ? `length ${words} words: over the 500 limit — cut to about 330 by shortening your own words (merge light results that say the same, drop repeated descriptions), keep every sentence the view gives word for word` : `length ${words} words (about 120–220)`);
  else if (words > 350) errors.push(`long prompt: ${words} words (the tested prompts are about 300)`);
  const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const has = (phrase) => { const ws = norm(phrase).split(' ').filter((w) => w.length > 3 && !/^(?:the|with|from|that|this|their|into|only|stay|stays)$/.test(w)); return !ws.length || ws.filter((w) => norm(text).includes(w)).length >= Math.ceil(ws.length * 0.6); };
  if (resolved.check.focusSentence && !norm(text).includes(norm(resolved.check.focusSentence))) errors.push('the focus sentence is not written word for word');
  for (const nm of resolved.check.layerNames) if (!has(nm)) errors.push(`layer "${nm}" is missing`);
  for (const nm of resolved.check.emitterNames) if (!has(nm)) errors.push(`visible light "${nm}" is missing`);
  // The tested reference sentence (12.44) is written word for word.
  for (const job of resolved.check.referenceJobs || []) if (!norm(text).includes(norm(job))) errors.push('the place reference sentence is not written word for word');
  if (resolved.check.perspective && !norm(text).includes(norm(resolved.check.perspective))) errors.push('the perspective sentence is not written word for word');
  const lr = resolved.check.lightResults;
  if (lr.length && !lr.some(has)) errors.push('no light result is written'); // hard (Codex x137: one A prompt had none)
  else if (lr.length && lr.filter(has).length < Math.ceil(lr.length / 2)) errors.push('the light results are mostly missing');
  // Every retained key light keeps at least one of its results (hard, Codex x138).
  if ((resolved.check.keyResults || []).some((g) => g.length && !g.some(has))) errors.push('the key light result is missing');
  if (/\b\d+(?:[.,]\d+)?\s?(?:[:–-]\s?\d+(?:[.,]\d+)?\s?)?:\s?1\b/.test(text)) errors.push('a contrast ratio number');
  for (const f of resolved.check.facts) {
    if (f.verbatim && f.original && !text.includes(f.original)) { errors.push(`the author's words are not kept: "${f.original.slice(0, 60)}"`); continue; }
    const ok = (list, share) => !list.length || list.filter((x) => lower.includes(x.toLowerCase())).length >= Math.ceil(list.length * share);
    if (!ok(f.terms, 0.5) && !ok(f.own || [], 0.6)) errors.push(`the author's ${f.block} is not kept: "${(f.normalized || f.original).slice(0, 60)}"`);
  }
  return errors;
}

// Phase 1 gate: Seedance video, Auto-direct (direction), plain text, no camera move or focus pull.
export function shotMapApplies({ family, kind, direction, json, mode, text }) {
  if (family !== 'seedance' || kind !== 'video' || !direction || json) return false;
  if (mode && !['reference', 'reference-to-video', 'text', 't2v', 'text-to-video'].includes(String(mode))) return false;
  const t = String(text || '');
  if (/\b(?:rack focus|pull(?:s|ing)? focus|focus (?:shifts?|moves?|pulls?|racks?)|dolly|tracking shot|orbit|zoom(?:s|ing)?|crane|push(?:es)? in|pull(?:s)? out|cut to|shot \d)\b/i.test(t)) return false;
  // Pan and tilt only as camera words ("she tilts her head", "pans for gold" are not camera moves — Codex x161).
  if (/\b(?:camera|shot|we|frame|lens|view)\b[^.]{0,40}\b(?:pans?|panning|tilts?|tilting)\b|\b(?:pans?|panning|tilts?|tilting) (?:up|down|left|right|across|over|to|toward|towards|from)\b(?![^.]{0,20}\b(?:her|his|their|its) (?:head|chin|face|cup|glass|hat))|\b(?:whip[- ]pan|pan shot|tilt shot)\b/i.test(t)) return false;
  return true;
}
