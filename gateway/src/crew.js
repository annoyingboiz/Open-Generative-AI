// Crew v3.1 (docs/research/cinema-atlas/crew-spec-v3.md): Astra works like a film crew.
//   A  picture survey (per picture, no prompt text, cached) → B director pass (text; pictures only when needed)
//   → C1 DP+gaffer, C2 design, C3 atmosphere, C4 colour (in parallel, one shared brief) → this file merges them
//   under author > continuity > observation > department → resolveShot (shot-map.js) → writer → validator.
// Nothing here reaches the video model directly: the writer view does, and the validator checks the prompt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ShotMapError, BEARINGS, RADII, ELEVATIONS, LAYERS, REGIONS, frameDirection, EQUIPMENT } from './shot-map.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PRODUCTION = JSON.parse(fs.readFileSync(path.join(HERE, 'crew', 'production.json'), 'utf8'));

const str = (v, max = 160) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const strs = (v, max = 12, len = 200) => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : []);
const pick = (v, list, dflt = null) => (list.includes(v) ? v : dflt);
const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const box = (b) => (Array.isArray(b) && b.length === 4 && b.every((x) => num(x) != null && x >= 0 && x <= 1) && b[2] > b[0] && b[3] > b[1] ? b.map(Number) : null);
const coord = (c) => (c && typeof c === 'object' ? { bearing: pick(c.bearing, BEARINGS, null), radius: pick(c.radius, RADII, null), elevation: pick(c.elevation, ELEVATIONS, 'level') } : null);
const esc = (w) => w.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&'); // no '-': invalid as an escape in u-mode
const wordRe = (w) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w.toLowerCase())}(?:s|es)?(?=[^\\p{L}\\p{N}]|$)`, 'iu');
const hasWord = (text, w) => wordRe(w).test(String(text || '').toLowerCase());

// ── Vocabulary ────────────────────────────────────────────────────────────────────────────────────────────────────
// Every word that must never reach the renderer (R3): the shot map's list, the crew terms' forbidden words, "lens".
export const FORBIDDEN = [...new Set([...EQUIPMENT, ...PRODUCTION.crewTerms.flatMap((t) => t.forbidden), 'lens', 'lenses'].map((w) => w.toLowerCase()))];
// allowed: words the author used in their own (non-lighting) meaning — a silk dress, a flag on a pole.
export function forbiddenIn(prose, allowed = []) {
  const p = String(prose || '').replace(/\{[^}]*\}/g, ' ').replace(/【[^】]*】/g, ' ');
  const ok = new Set(allowed.map((w) => w.toLowerCase()));
  return FORBIDDEN.filter((w) => !ok.has(w) && hasWord(p, w));
}
// Crew words in the author's text: unambiguous ones resolved here; ambiguous ones go to the director pass.
export function crewTermsIn(text) {
  const t = String(text || '');
  const out = [];
  for (const term of PRODUCTION.crewTerms) {
    const fb = new Set(term.forbidden.map((w) => w.toLowerCase()));
    const hit = [...term.aliases.filter((a) => fb.has(a)), ...term.forbidden].find((a) => hasWord(t, a));
    if (hit) out.push({ term: term.term, alias: hit, result: term.result, ambiguous: Boolean(term.ambiguous), forbidden: term.forbidden });
  }
  // A longer alias wins ("black pro-mist" over "pro-mist"). Only equipment words need translating: "golden hour" or
  // "silhouette" are what the viewer sees and stay as written.
  return out.filter((x) => !out.some((y) => y !== x && y.alias.length > x.alias.length && y.alias.includes(x.alias)))
    .filter((x) => x.forbidden.some((w) => w.toLowerCase() === x.alias.toLowerCase()));
}

// ── Era (structured, R5): the scene's years; crew-added things newer than the scene end are dropped ───────────────
export function eraRange(era) {
  const t = String(era || '').toLowerCase();
  if (!t || /\b(?:now|today|modern|contemporary|present|20(?:2|3)0s)\b/.test(t)) return null; // no limit
  let m = /\b(1[5-9]|20)(\d)0s\b/.exec(t);
  if (m) { const y = Number(`${m[1]}${m[2]}0`); return [y, y + 9]; }
  m = /\b(?:'|’)?([2-9])0s\b/.exec(t);
  if (m) { const y = 1900 + Number(m[1]) * 10; return [y, y + 9]; }
  m = /\b(1[5-9]\d\d|20[0-2]\d)\b/.exec(t);
  if (m) return [Number(m[1]), Number(m[1])];
  m = /\b(1[5-9]|2[01])(?:th|st) century\b/.exec(t);
  if (m) { const c = Number(m[1]); return [(c - 1) * 100, (c - 1) * 100 + 99]; }
  if (/victorian/.test(t)) return [1837, 1901];
  if (/medieval|middle ages/.test(t)) return [500, 1500];
  return null;
}
const ALLOW = PRODUCTION.design.allowList;
export function allowClassOf(name) {
  const n = String(name || '').toLowerCase();
  let best = null;
  for (const c of ALLOW) for (const w of c.words) if (hasWord(n, w) && (!best || w.length > best.w.length)) best = { c, w };
  return best?.c || null;
}
// Story-claim words. Names of crew-added things (broad: a name is a noun phrase) and, narrower, the written prompt
// (prose: "broken reflections" or "screen left" must not trip it).
const CLAIM_RE = /\b(?:photo|photograph|portrait|picture frame|framed picture|poster|letter|newspaper|magazine|sign(?:age)?|label|logo|crucifix|cross|rosary|icon|flag|banner|medal|trophy|award|certificate|diploma|pill|pills|medicine|medication|syringe|bottle|whisk(?:e)?y|wine|beer|vodka|liquor|cigarette|cigar|ashtray|drug|money|cash|banknote|coins?|jewell?ery|diamond|gun|pistol|rifle|knife|sword|weapon|blood|stain|broken|shattered|cracked|toy|drawing|child'?s|pregnan\w*|ultrasound|eviction|police|badge|uniform|phone|smartphone|laptop|computer|tv|television|screen|cat|dog|bird|animal)\b/i;
const CLAIM_PROSE_RE = /(?<![\w-])(?:photograph|photo|framed photo|portrait of|picture of|poster|letter|newspaper|logo|banner|certificate|crucifix|rosary|medal|trophy|pills|medication|syringe|drugs|cash|banknotes|coins|jewell?ery|whisk(?:e)?y|wine bottle|beer|vodka|cigarette|cigar|ashtray|gun|pistol|rifle|knife|sword|weapon|blood|bloodstain|stains|toy|child's drawing|pregnancy test|ultrasound|eviction|police badge|smartphone|laptop|television|tv screen|dog|cat|parrot)(?![\w-])/i;

// The author's negatives: which words may appear only negated ("no smoke", "without bottles"); "dry" and "clean
// air" forbid their opposites; "empty"/"bare" forbid added things in the background.
const NEG_STOP = /^(?:the|a|an|any|more|other|extra|one|some|visible|people|person)$/i;
export function negativesOf(f) {
  const t = `${f.original || ''} ${f.normalized || ''}`.toLowerCase();
  const out = new Set();
  for (const m of t.matchAll(/\b(?:no|without|never|not any|nothing but|free of)\s+((?:[\p{L}-]+\s+){0,2}[\p{L}-]+)/giu)) {
    const ws = m[1].split(/\s+/).filter((w) => w.length > 2 && !NEG_STOP.test(w));
    if (ws.length) out.add(ws[ws.length - 1].replace(/s$/, ''));
  }
  if (/\bdry\b/.test(t)) ['wet', 'puddle', 'rain'].forEach((w) => out.add(w));
  if (/\b(?:clean|clear) air\b/.test(t)) ['haze', 'smoke', 'fog', 'dust'].forEach((w) => out.add(w));
  return { words: [...out], empty: /\b(?:empty|bare)\b/.test(t) };
}

// ── A: picture survey ─────────────────────────────────────────────────────────────────────────────────────────────
const FINISHES = ['matte', 'satin', 'gloss', 'glass', 'metal', 'fabric', 'skin'];
const VALUES = ['dark', 'mid', 'light'];
export function normalizeSurvey(s, { tag, role }) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new ShotMapError('survey: not an object');
  const ids = new Set();
  const take = (id) => { const k = str(id, 30); if (!k || ids.has(k)) return null; ids.add(k); return k; };
  const entities = (Array.isArray(s.entities) ? s.entities : []).slice(0, 40).map((e) => ({
    localId: take(e?.localId || e?.id), name: str(e?.name, 60).split(' ').slice(0, 6).join(' '), kind: str(e?.kind, 30) || 'prop', refBox: box(e?.refBox),
    sceneCoord: coord(e?.sceneCoord), anchorWords: str(e?.anchorWords || e?.anchor, 80) || null, material: str(e?.material, 40) || null,
    finish: pick(e?.finish, FINISHES, null), value: pick(e?.value, VALUES, null), colours: strs(e?.colours, 4, 30), eraCues: strs(e?.eraCues, 3, 40), state: str(e?.state, 40) || null,
    confidence: num(e?.confidence),
  })).filter((e) => e.localId && e.name);
  const known = new Set(entities.map((e) => e.localId));
  const emitters = (Array.isArray(s.emitters) ? s.emitters : []).slice(0, 20).map((m) => ({
    id: take(m?.id), entityId: known.has(m?.entityId) ? m.entityId : null, kind: str(m?.kind, 30) || 'light', state: m?.state === 'off' ? 'off' : 'on',
    colour: str(m?.colour, 30) || null, hardness: pick(m?.hardness, ['hard', 'soft', 'mixed'], null), size: pick(m?.size, ['point', 'small', 'area', 'extended'], 'small'),
    coordMode: m?.coordMode === 'incoming-direction' ? 'incoming-direction' : 'position', sceneCoord: coord(m?.sceneCoord), refBox: box(m?.refBox),
    lightOnSubject: str(m?.lightOnSubject, 80) || null, confidence: num(m?.confidence),
  })).filter((m) => m.id);
  const cam = s.referenceCamera && typeof s.referenceCamera === 'object' ? s.referenceCamera : {};
  const env = s.environment && typeof s.environment === 'object' ? s.environment : {};
  const out = {
    surveyVersion: 'picture-survey/1', ...(tag ? { tag } : {}), lockedRole: role || pick(s.lockedRole || s.role, ['character', 'wardrobe', 'place', 'background-piece', 'object', 'style'], 'object'),
    description: str(s.description, 200),
    environment: { insideOutside: pick(env.insideOutside, ['interior', 'exterior', 'mixed'], null), placeType: str(env.placeType, 60) || null, scale: str(env.scale, 30) || null, eraCues: strs(env.eraCues, 4, 40) },
    basis: s.basis && typeof s.basis === 'object' ? (() => { const ax = s.basis.axis || {}; const f = ax.fromAnchorId ?? ax.from; const t = ax.toAnchorId ?? ax.to; return { originAnchorId: known.has(s.basis.originAnchorId) ? s.basis.originAnchorId : null, axis: { fromAnchorId: known.has(f) ? f : null, toAnchorId: known.has(t) ? t : null }, confidence: num(s.basis.confidence) }; })() : null,
    referenceCamera: { viewFrom: coord(cam.viewFrom), viewLookAt: pick(cam.viewLookAt, BEARINGS, null), height: str(cam.height, 30) || null, angle: str(cam.angle, 30) || null, fovClass: pick(cam.fovClass, ['wide', 'normal', 'long'], null), confidence: num(cam.confidence) },
    planes: (Array.isArray(s.planes) ? s.planes : []).slice(0, 12).map((p) => ({ id: str(p?.id, 30), kind: pick(p?.kind, ['wall', 'floor', 'ceiling', 'window', 'opening'], 'wall'), sceneCoord: coord(p?.sceneCoord), refBox: box(p?.refBox), material: str(p?.material, 40) || null, finish: pick(p?.finish, FINISHES, null), value: pick(p?.value, VALUES, null), colours: strs(p?.colours, 3, 30) })).filter((p) => p.id),
    entities, emitters,
    spatialRelations: (Array.isArray(s.spatialRelations) ? s.spatialRelations : []).slice(0, 30).map((r) => ({ subject: str(r?.subject, 30), relation: str(r?.relation, 20), object: str(r?.object, 30) })).filter((r) => known.has(r.subject) && known.has(r.object)),
    standSpots: (Array.isArray(s.standSpots) ? s.standSpots : []).slice(0, 8).map((p, i) => ({ id: str(p?.id, 20) || `s${i + 1}`, supportEntityId: known.has(p?.supportEntityId) ? p.supportEntityId : null, refBox: box(p?.refBox), sceneCoord: coord(p?.sceneCoord), posture: pick(p?.posture, ['standing', 'sitting'], 'standing'), confidence: num(p?.confidence) })),
    palette: strs(s.palette, 5, 30), wallValue: pick(s.wallValue, VALUES, null), glossySurfaces: strs(s.glossySurfaces, 6, 40),
    roleData: s.roleData && typeof s.roleData === 'object' && !Array.isArray(s.roleData) ? Object.fromEntries(Object.entries(s.roleData).slice(0, 10).map(([k, v]) => [str(k, 30), Array.isArray(v) ? strs(v, 6, 80) : str(typeof v === 'string' ? v : '', 160)]).filter(([k, v]) => k && (Array.isArray(v) ? v.length : v))) : null,
    uncertainties: strs(s.uncertainties, 6, 120), needsVisionReasons: strs(s.needsVisionReasons, 4, 120),
  };
  if (!out.entities.length && !out.description) throw new ShotMapError('survey: empty');
  return out;
}
// A picture the director pass must see itself (spec §1): place geometry it cannot trust from the survey.
export function picturesNeeded(surveys) {
  const places = surveys.filter((s) => s.survey && s.survey.lockedRole === 'place');
  const need = new Set(surveys.filter((s) => !s.survey).map((s) => s.tag));
  for (const p of places) {
    const c = p.survey.referenceCamera?.confidence;
    if ((c != null && c < 0.5) || (p.survey.needsVisionReasons || []).length) need.add(p.tag);
  }
  // Several place views: no registration pass yet → the director sees them together.
  if (places.length > 1) for (const p of places) need.add(p.tag);
  return [...need];
}

// ── B: the director pass extras ───────────────────────────────────────────────────────────────────────────────────
const STYLE_KEYS = ['contrast', 'keyHardness', 'fill', 'separation', 'background', 'haze', 'colour'];
export function normalizeDirector(raw, analysis, { surveys = [], crewHits = [] } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const archIds = new Set(PRODUCTION.archetypes.map((a) => a.id));
  const ids = new Set(analysis.scene.entities.map((e) => e.id));
  // Entities taken from a survey: the survey's own box and finish win over what the text pass copied.
  const byTag = new Map(surveys.filter((s) => s.survey).map((s) => [`@${String(s.tag).replace(/^@/, '').toLowerCase()}`, s.survey]));
  for (const e of analysis.scene.entities) {
    const m = /^(@[a-z][a-z0-9_]*):(.+)$/i.exec(String(e.fromSurvey || ''));
    const sv = m ? byTag.get(m[1].toLowerCase()) : null;
    const se = sv?.entities.find((x) => x.localId === m[2]);
    if (se) { e.refTag = m[1]; e.refBox = e.refBox || se.refBox; e.finish = se.finish; e.value = se.value; e.colours = se.colours; if (!e.sceneCoord?.bearing && se.sceneCoord?.bearing) e.sceneCoord = se.sceneCoord; }
  }
  const brief = r.productionBrief && typeof r.productionBrief === 'object' ? r.productionBrief : {};
  const facts = analysis.facts;
  // Polarity: the author's negatives ("no smoke", "empty wall") — from the pass, else from the words.
  for (const f of facts) {
    const want = (Array.isArray(r.factPolarity) ? r.factPolarity : []).find((x) => x?.factId === f.id)?.polarity;
    const neg = negativesOf(f);
    f.polarity = want === 'negative' || (!want && (neg.words.length || neg.empty)) ? 'negative' : 'positive';
    f.neg = neg;
  }
  // Crew words: code finds them; the pass resolves the ambiguous ones (a butterfly frame vs butterfly lighting).
  const chosen = new Map((Array.isArray(r.crewTerms) ? r.crewTerms : []).map((x) => [str(x?.term, 60).toLowerCase(), x]));
  const crewTerms = crewHits.filter((h) => !h.ambiguous || chosen.has(h.term.toLowerCase())).map((h) => ({ term: h.term, alias: h.alias, result: str(chosen.get(h.term.toLowerCase())?.visibleResult, 220) || h.result, forbidden: h.forbidden }));
  const spIn = r.styleParameters && typeof r.styleParameters === 'object' ? r.styleParameters : {};
  const styleParameters = Object.fromEntries(Object.entries(spIn).filter(([k]) => STYLE_KEYS.includes(k)).map(([k, v]) => [k, { value: str(v?.value ?? v, 80), authority: pick(v?.authority, ['author', 'panel', 'style'], 'style'), sourceStyle: str(v?.sourceStyle, 40) || null, operation: v?.operation === 'explicit-compromise' ? 'explicit-compromise' : 'select', rule: str(v?.rule, 60) || null }]).filter(([, v]) => v.value));
  const it = r.intent && typeof r.intent === 'object' ? r.intent : {};
  const bl = r.blocking && typeof r.blocking === 'object' ? r.blocking : {};
  const palette = brief.palette && typeof brief.palette === 'object' ? brief.palette : {};
  const pr = brief.practicals && typeof brief.practicals === 'object' ? brief.practicals : {};
  return {
    intent: { beat: str(it.beat, 160), notice: str(it.notice, 160), change: str(it.change, 160) },
    archetypes: strs(r.archetypes, 3, 50).filter((a) => archIds.has(a)),
    lightingSchool: /documentary|available/i.test(String(r.styles || '')) ? 'motivated' : pick(r.lightingSchool, ['motivated', 'manufactured'], 'motivated'),
    styles: strs(r.styles, 3, 40), styleParameters, colourRelationship: str(r.colourRelationship, 160) || null,
    crewTerms, needsVision: strs(r.needsVision, 6, 40),
    blocking: { subjectSpotEntityId: ids.has(bl.subjectSpotEntityId) ? bl.subjectSpotEntityId : null, standSpotId: str(bl.standSpotId, 40) || null, path: str(bl.path, 120) || null, gaze: str(bl.gaze, 80) || null },
    brief: {
      valueRelation: pick(brief.valueRelation, ['darker', 'brighter', 'equal'], null),
      palette: { physical: strs(palette.physical, 6, 30), protected: strs(palette.protected, 4, 30) },
      practicals: { existing: strs(pr.existing, 8, 40).filter((x) => ids.has(x)), candidates: (Array.isArray(pr.candidates) ? pr.candidates : []).slice(0, 4).map((c, i) => ({ id: str(c?.id, 20) || `p${i + 1}`, where: str(c?.where, 80), why: str(c?.why, 80) })).filter((c) => c.where) },
      atmosphereIntent: { allowed: brief.atmosphereIntent?.allowed !== false, motivations: strs(brief.atmosphereIntent?.motivations, 4, 60) },
      surfaces: { wallValue: pick(brief.surfaces?.wallValue, VALUES, null), wet: brief.surfaces?.wet === true },
    },
  };
}

// The brief every department reads (spec §2): one object, built in code from A, B and the author.
export function productionBrief(analysis, director, { surveys = [], look = {} } = {}) {
  const locks = analysis.facts.map((f) => {
    const hit = director.crewTerms.find((t) => hasWord(`${f.original} ${f.normalized}`, t.alias));
    return { factId: f.id, block: f.block, polarity: f.polarity, text: f.normalized || f.original, ...(hit ? { visibleResult: hit.result } : {}) };
  });
  const visibleIds = new Set(analysis.shot.entities.filter((s) => s.frameState !== 'offFrame' && s.presence !== 'forbidden').map((s) => s.entityId));
  const palette = [...new Set([...director.brief.palette.physical, ...surveys.flatMap((s) => s.survey?.palette || [])])].slice(0, 8);
  return {
    authorLocks: locks,
    continuity: { timeOfDay: analysis.scene.environment.timeOfDay, weather: analysis.scene.environment.weather, era: analysis.scene.environment.era || look.era || null, insideOutside: analysis.scene.environment.insideOutside, placeType: analysis.scene.environment.placeType },
    sourceGraph: analysis.scene.emitters.map((m) => ({ id: m.id, kind: m.kind, entity: m.entityId ? analysis.scene.entities.find((e) => e.id === m.entityId)?.name : null, sceneCoord: m.sceneCoord, coordMode: m.coordMode, state: m.state, colour: m.colour, hardness: m.hardness, size: m.size, authorLocked: m.source === 'user-text' })),
    entities: analysis.scene.entities.map((e) => { const s = analysis.shot.entities.find((x) => x.entityId === e.id); return { id: e.id, name: e.name, kind: e.kind, layer: s?.depthLayer || null, region: s?.screenRegion || null, inFrame: visibleIds.has(e.id), finish: e.finish || null, value: e.value || null, surfaceIds: e.surfaceIds }; }),
    camera: analysis.shot.camera, focus: analysis.shot.focus,
    valueRelation: director.brief.valueRelation,
    palette: { physical: palette, protected: director.brief.palette.protected },
    practicals: director.brief.practicals,
    atmosphereIntent: director.brief.atmosphereIntent,
    surfaces: director.brief.surfaces,
    blocking: director.blocking, intent: director.intent,
    archetypes: director.archetypes, lightingSchool: director.lightingSchool,
    styles: director.styles, styleParameters: Object.fromEntries(Object.entries(director.styleParameters).map(([k, v]) => [k, v.value])),
  };
}
// Only the archetypes the director chose, with the department's own columns (keeps each prompt short).
export function archetypeSlice(ids, cols) {
  return PRODUCTION.archetypes.filter((a) => ids.includes(a.id)).map((a) => Object.fromEntries([['id', a.id], ['name', a.name], ...cols.filter((c) => a[c]).map((c) => [c, a[c]])]));
}

// ── C1..C4 normalisers ────────────────────────────────────────────────────────────────────────────────────────────
const AUDIT = {
  C1: ['source-hierarchy', 'modelling', 'separation', 'exposure', 'practicals-reflections', 'motion', 'discretionary'],
  C2: ['sightlines', 'depth-planes', 'practicals-windows', 'surfaces', 'palette-accent', 'provenance'],
  C3: ['medium', 'density', 'revealer', 'motion', 'receiving-surfaces'],
  C4: ['palette', 'curve', 'blacks', 'highlights', 'protected', 'finish'],
};
export const AUDIT_ITEMS = AUDIT;
function normAudit(raw, dept) {
  const a = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const k of AUDIT[dept]) { const v = a[k]; if (v && typeof v === 'object') out[k] = { status: pick(v.status, ['use', 'skip', 'locked'], 'skip'), ...(str(v.result, 140) ? { result: str(v.result, 140) } : {}), ...(str(v.reasonCode, 40) ? { reasonCode: str(v.reasonCode, 40) } : {}) }; }
  const missing = AUDIT[dept].filter((k) => !out[k]);
  return { audit: out, missing };
}
// An audit with gaps is a refused answer (one deliberate retry of that department only).
export function auditOrThrow(raw, dept) {
  const { audit, missing } = normAudit(raw?.audit, dept);
  if (missing.length) throw new ShotMapError(`${dept}: audit items missing: ${missing.join(', ')}`);
  return audit;
}
export function normalizeDesign(raw, analysis) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ShotMapError('C2: not an object');
  const audit = auditOrThrow(raw, 'C2');
  const items = (Array.isArray(raw.addedForLook) ? raw.addedForLook : []).slice(0, 8).map((x, i) => ({
    id: `d${i + 1}`, name: str(x?.name, 60).split(' ').slice(0, 6).join(' '), cls: str(x?.class || x?.cls, 40) || null,
    layer: pick(x?.layer, ['extreme-foreground', 'foreground', 'near', 'middle', 'far'], 'middle'), screenRegion: pick(x?.screenRegion, REGIONS, null),
    frameFunction: str(x?.frameFunction, 100), why: str(x?.whyHere || x?.why, 100), practicalId: str(x?.practicalId, 20) || null,
    result: str(x?.result || x?.visibleResult, 140) || null, storyPermission: str(x?.storyPermission, 100) || null,
  })).filter((x) => x.name);
  const ents = new Set(analysis.scene.entities.map((e) => e.id));
  const surfaces = (Array.isArray(raw.surfaces) ? raw.surfaces : []).slice(0, 4).map((s) => ({ target: ents.has(s?.target) ? s.target : str(s?.target, 40), change: str(s?.change, 60), result: str(s?.visibleResult || s?.result, 140) })).filter((s) => s.change && s.result);
  return { audit, items, surfaces };
}
const MEDIA = ['none', 'haze', 'smoke', 'fog', 'steam', 'dust', 'rain', 'wet-down', 'breath', 'ash'];
export function normalizeAtmos(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ShotMapError('C3: not an object');
  const audit = auditOrThrow(raw, 'C3');
  const z = raw.zones && typeof raw.zones === 'object' ? raw.zones : {};
  return { audit, medium: pick(raw.medium, MEDIA, 'none'), motivation: str(raw.motivation, 120), revealedByEmitterId: str(raw.revealedByEmitterId, 40) || null,
    zones: { near: str(z.near, 100) || null, middle: str(z.middle, 100) || null, far: str(z.far, 100) || null }, physics: strs(raw.physics, 3, 120), result: str(raw.result, 140) || null };
}
export function normalizeColour(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ShotMapError('C4: not an object');
  const audit = auditOrThrow(raw, 'C4');
  return { audit, curve: str(raw.curve, 100) || null, blacks: str(raw.blacks, 100) || null, highlights: str(raw.highlights, 100) || null, skin: str(raw.skin, 100) || null, finish: str(raw.finish, 100) || null, paletteUse: strs(raw.paletteUse, 5, 30) };
}

// ── D: merge (spec §4) ────────────────────────────────────────────────────────────────────────────────────────────
// Returns { add: entities/shot entries to inject before resolveShot, atmosphere, colour, dressing, surfaces, dropped }.
const DIRECTION_RE = /\b(?:from (?:the )?(?:left|right|above|below|behind|front)|frame (?:left|right)|backlit|rim|edge light|shadow side|reflection|reflects|glow(?:s|ing)? (?:on|from)|beam|shaft)\b/i;
const BEAM_RE = /\b(?:beam|beams|shaft|shafts|rays?|streaks?|god rays|volumetric)\b/i;
export function mergeCrew(analysis, director, brief, { design = null, atmos = null, colour = null, look = {}, userText = '' } = {}) {
  const dropped = [];
  const negatives = analysis.facts.filter((f) => f.polarity === 'negative');
  const authorText = `${userText} ${analysis.facts.map((f) => `${f.original} ${f.normalized}`).join(' ')}`.toLowerCase();
  const vetoed = (text) => negatives.find((f) => (f.neg?.words || []).some((w) => hasWord(text, w)));
  const emptyAsked = negatives.some((f) => f.neg?.empty);
  const onlyLight = /\b(?:the only light|only light(?:ing)? (?:is|comes)|lit only by|no other lights?|available light only|only (?:the )?available light)\b/i.test(userText);
  const range = eraRange(brief.continuity.era);
  const subj = analysis.shot.entities.find((s) => s.entityId === analysis.shot.camera.lookAtEntityId);
  const covers = (region) => region && subj?.screenRegion && (region === subj.screenRegion || region === 'full-frame' || (region === 'centre' && /centre/.test(subj.screenRegion)));

  // C2 items: allow-list, story claims, author negatives, era, foreground cover, budgets.
  const dressing = [];
  const add = [];
  let accent = 0;
  let life = 0;
  for (const it of design?.items || []) {
    // The author's own thing: its head noun (last word) is in the author's text. A story word in the name is refused
    // unless that very word is the author's (a table the author named does not let "a family photo on the table" in).
    const head = it.name.toLowerCase().replace(/[^\p{L}\s-]/gu, ' ').trim().split(/\s+/).filter((w) => !/^(?:on|in|at|of|by|near|with)$/.test(w));
    const headNoun = head[head.length - 1] || '';
    const pre = it.name.toLowerCase().split(/\s+(?:on|in|at|by|near|with|under|over|behind)\s+/)[0];
    const cls = allowClassOf(pre);
    const named = Boolean(headNoun) && hasWord(authorText, headNoun) && !/\s(?:on|in|at|by|near|with|under|over|behind)\s/.test(it.name.toLowerCase());
    const claim = [...it.name.matchAll(new RegExp(CLAIM_RE.source, 'gi'))].map((m) => m[0]).find((w) => !hasWord(authorText, w)) ? { 0: 'x' } : null;
    const no = vetoed(it.name);
    const why = no ? `the author said "${(no.original || no.normalized).slice(0, 50)}"`
      : claim ? 'it would say something about the story'
        : !named && !cls ? 'not a neutral set-dressing thing'
          : !named && cls?.from && range && cls.from > range[1] ? `not of the scene's time (${brief.continuity.era})`
            : FRONTISH(it.layer) && covers(it.screenRegion) ? 'it would cover the subject'
              : emptyAsked && !FRONTISH(it.layer) ? 'the author wants it empty'
              : cls?.practical && onlyLight ? 'the author allowed only the existing light'
                : cls?.cls === 'background-life' && (life += 1) > 1 ? 'one piece of background life is enough'
                  : dressing.length >= 4 ? 'four added things are enough' : null;
    if (why) { dropped.push({ by: 'design', what: it.name, why }); continue; }
    if (/accent/i.test(it.frameFunction) && (accent += 1) > 1) { dropped.push({ by: 'design', what: it.name, why: 'one colour accent is enough' }); continue; }
    const id = `crew_${it.id}`;
    add.push({
      entity: { id, kind: cls?.practical ? 'light-fixture' : 'prop', name: it.name, sceneCoord: null, surfaceIds: [], referenceTags: [], refBox: null, refTag: null, anchor: null, source: 'astra-inference', era: null, crewAdded: true },
      shot: { entityId: id, presence: 'allowed', frameState: 'visible', screenRegion: it.screenRegion || (FRONTISH(it.layer) ? 'edge' : null), depthLayer: it.layer, depthRangeM: null, readability: 'may-be-soft', faceOrientation: null, frameShare: null },
      emitter: cls?.practical ? { id: `${id}_light`, entityId: id, kind: cls.cls.replace('practical-', ''), coordMode: 'position', sceneCoord: null, state: 'on', colour: null, hardness: 'soft', size: 'small', reach: null, source: 'astra-inference', anchor: null } : null,
    });
    dressing.push({ name: it.name, layer: it.layer, ...(it.result ? { result: it.result } : {}) });
  }
  const surfaces = [];
  for (const s of design?.surfaces || []) {
    const no = vetoed(`${s.change} ${s.result}`);
    if (no) { dropped.push({ by: 'design', what: s.change, why: `the author said "${(no.original || no.normalized).slice(0, 50)}"` }); continue; }
    if (/\bwet\b/i.test(s.change) && brief.continuity.insideOutside === 'interior' && !/\bwet\b/i.test(authorText)) { dropped.push({ by: 'design', what: s.change, why: 'wet floors indoors need the author' }); continue; }
    surfaces.push({ change: s.change, result: s.result });
  }

  // C3 atmosphere: author negatives, documentary, a revealer for beams, receiving surfaces for rain.
  let atmosphere = null;
  if (atmos && atmos.medium !== 'none') {
    const no = vetoed(atmos.medium) || (atmos.medium === 'haze' && vetoed('smoke')) || (atmos.medium === 'wet-down' && vetoed('wet'));
    const documentary = /documentary|available/i.test(brief.styles.join(' ')) || onlyLight;
    const authorAsked = hasWord(authorText, atmos.medium) || (atmos.medium === 'wet-down' && /\bwet\b/i.test(authorText));
    if (no) dropped.push({ by: 'atmosphere', what: atmos.medium, why: `the author said "${(no.original || no.normalized).slice(0, 50)}"` });
    else if (documentary && !authorAsked && !/weather|action/i.test(atmos.motivation)) dropped.push({ by: 'atmosphere', what: atmos.medium, why: 'documentary or available light adds nothing to the air' });
    else if (brief.atmosphereIntent.allowed === false && !authorAsked) dropped.push({ by: 'atmosphere', what: atmos.medium, why: 'nothing in the place, weather or action makes it' });
    else {
      let result = atmos.result;
      const em = atmos.revealedByEmitterId ? analysis.scene.emitters.find((m) => m.id === atmos.revealedByEmitterId && m.state === 'on') : null;
      const fd = em ? frameDirection(em.sceneCoord, analysis.shot.camera.coord, { subject: analysis.scene.entities.find((e) => e.id === analysis.shot.camera.lookAtEntityId)?.sceneCoord, mode: em.coordMode }) : null;
      const behindOrSide = fd?.rel != null && Math.abs(fd.rel) < 112.5;
      if (result && BEAM_RE.test(result) && !behindOrSide) { dropped.push({ by: 'atmosphere', what: 'visible beams', why: 'no light from behind or the side to show them' }); result = null; }
      const zones = Object.entries(atmos.zones).filter(([, v]) => v && !(BEAM_RE.test(v) && !behindOrSide)).map(([k, v]) => `${k === 'near' ? 'near the camera' : k === 'middle' ? 'around the subject' : 'far behind'}: ${v}`);
      atmosphere = { medium: atmos.medium, result: result || null, zones: zones.slice(0, 3), physics: atmos.physics };
      if (atmos.medium === 'rain' && !vetoed('wet')) surfaces.push({ change: 'wet from the rain', result: 'wet ground and surfaces catch broken reflections' });
    }
  }

  // C4 colour: words only; colours from the brief or the accepted accent; no directions, objects or reflections.
  let col = null;
  if (colour) {
    const allowed = new Set([...brief.palette.physical, ...brief.palette.protected, ...dressing.map((d) => d.name), authorText, ...analysis.scene.entities.map((e) => e.name)].join(' ').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));
    const keep = (v, k) => { if (!v) return null; if (DIRECTION_RE.test(v)) { dropped.push({ by: 'colour', what: `${k}: ${v}`, why: 'a grade cannot make light directions or reflections' }); return null; } return vetoed(v) ? null : v; };
    const paletteUse = colour.paletteUse.filter((c) => { const ok = c.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2).every((w) => allowed.has(w) || /^(?:warm|cool|deep|pale|soft|neutral|dark|light|muted|rich|clean|dirty|natural|skin|tones?|whites?|blacks?|near|subdued|faint|slight|bright|dim|low|high|dusty|burnt|warmish|coolish|greyish|grayish)$/.test(w)); if (!ok) dropped.push({ by: 'colour', what: c, why: 'a colour the scene does not have' }); return ok; });
    col = { curve: keep(colour.curve, 'curve'), blacks: keep(colour.blacks, 'blacks'), highlights: keep(colour.highlights, 'highlights'), skin: keep(colour.skin, 'skin'), finish: keep(colour.finish, 'finish'), palette: paletteUse };
  }
  return { add, dressing, surfaces, atmosphere, colour: col, dropped };
}
const FRONTISH = (layer) => layer === 'extreme-foreground' || layer === 'foreground';

// Inject the accepted crew things into the analysis (they get layers and blur from the resolver like any thing).
export function injectCrew(analysis, merged) {
  for (const a of merged.add) {
    analysis.scene.entities.push(a.entity);
    analysis.shot.entities.push(a.shot);
    if (a.emitter) analysis.scene.emitters.push(a.emitter);
  }
}

// The writer view and the checks gain the crew's results (spec §4.9, §5).
export function finishMap(map, merged, director, analysis) {
  const v = map.writerView;
  // Crew words: the writer gets the look, never the word (R3).
  const fix = (t) => { let s = String(t || ''); for (const c of director.crewTerms) s = s.replace(new RegExp(esc(c.alias), 'ig'), 'light'); return s; };
  if (director.crewTerms.length) {
    v.authorLight = v.authorLight.map(fix).concat(director.crewTerms.map((c) => `It looks like this: ${c.result}`));
    v.sceneFacts = v.sceneFacts.map(fix);
    v.style.facts = v.style.facts.map(fix);
  }
  v.dressing = merged.dressing.map((d) => ({ name: d.name, where: d.layer === 'extreme-foreground' || d.layer === 'foreground' ? 'between the camera and the subject, soft' : d.layer === 'far' ? 'far behind' : 'behind the subject', ...(d.result ? { result: d.result } : {}) }));
  v.surfaces = merged.surfaces.map((s) => s.result);
  if (merged.atmosphere) v.atmosphere = { medium: merged.atmosphere.medium, result: merged.atmosphere.result, zones: merged.atmosphere.zones, physics: merged.atmosphere.physics };
  // Colour in one short line for the writer: palette, contrast, skin; a finish only when there is one (7.12 dry run:
  // five colour sentences made 400-word prompts).
  if (merged.colour) {
    const c = merged.colour;
    const finish = c.finish && !/\b(?:no|without|clean|none)\b/i.test(c.finish) ? c.finish : null;
    v.colour = { palette: c.palette.slice(0, 4), contrast: c.curve, skin: c.skin, ...(finish ? { finish } : {}) };
  }
  v.intent = { notice: director.intent.notice || null };
  // Checks: fact terms without the crew word; dressing, atmosphere, palette present; negatives and claims.
  for (const f of map.check.facts.concat(map.check.allFacts || [])) {
    const words = director.crewTerms.flatMap((c) => [c.alias, ...c.forbidden]).map((w) => w.toLowerCase());
    f.terms = (f.terms || []).filter((t) => !words.some((w) => t.toLowerCase().includes(w) || w.includes(t.toLowerCase())));
    f.own = (f.own || []).filter((t) => !words.some((w) => t.toLowerCase().includes(w) || w.includes(t.toLowerCase())));
  }
  // A forbidden word the author used in its everyday meaning (not resolved as a crew word) may stay.
  const crewWords = new Set(director.crewTerms.flatMap((c) => [c.alias, ...c.forbidden]).map((w) => w.toLowerCase()));
  const authorAll = (map.check.allFacts || []).map((f) => `${f.original} ${f.normalized}`).join(' ');
  map.check.allowedWords = FORBIDDEN.filter((w) => !crewWords.has(w) && hasWord(authorAll, w));
  map.check.dressingNames = merged.dressing.map((d) => d.name);
  map.check.atmosphereMedium = merged.atmosphere?.medium && merged.atmosphere.medium !== 'none' ? merged.atmosphere.medium : null;
  map.check.palette = (merged.colour?.palette || []).slice(0, 4);
  map.check.negatives = analysis.facts.filter((f) => f.polarity === 'negative');
  map.check.sceneNames = analysis.scene.entities.map((e) => e.name.toLowerCase());
  map.crew = { archetypes: director.archetypes, school: director.lightingSchool, dressing: merged.dressing, surfaces: merged.surfaces, atmosphere: merged.atmosphere, colour: merged.colour, dropped: merged.dropped };
  return map;
}

// Extra checks of the written prompt; hard = never returned to the renderer (spec §1.1, §5).
const MEDIUM_WORDS = { haze: ['haze', 'hazy', 'mist'], smoke: ['smoke', 'smoky'], fog: ['fog', 'foggy', 'mist'], steam: ['steam'], dust: ['dust', 'dusty'], rain: ['rain', 'raining', 'wet'], 'wet-down': ['wet', 'damp', 'rain'], breath: ['breath'], ash: ['ash'] };
export function validateCrew(prompt, map, { userText = '' } = {}) {
  const hard = [];
  const soft = [];
  const text = String(prompt || '');
  const prose = text.replace(/\{[^}]*\}/g, ' ').replace(/【[^】]*】/g, ' ');
  for (const w of forbiddenIn(prose, map.check.allowedWords || [])) hard.push(`equipment word "${w}"`);
  const lower = prose.toLowerCase();
  const author = `${userText} ${(map.check.allFacts || []).map((f) => `${f.original} ${f.normalized}`).join(' ')}`.toLowerCase();
  // A story claim the author did not make and the scene does not have.
  for (const m of lower.matchAll(new RegExp(CLAIM_PROSE_RE.source, 'gi'))) {
    if (!author.includes(m[0]) && !map.check.sceneNames.some((n) => n.includes(m[0]))) { hard.push(`"${m[0]}" is not in the author's scene`); break; }
  }
  for (const f of map.check.negatives || []) {
    // The noun of a negative may appear only negated ("no smoke", "without bottles").
    for (const w of f.neg?.words || []) {
      const re = new RegExp(`((?:[\\p{L}'-]+\\s+){0,3})(?<![\\p{L}-])${esc(w.toLowerCase())}(?:s|es)?(?![\\p{L}-])`, 'giu');
      if ([...lower.matchAll(re)].some((m) => !/\b(?:no|without|never|not|nothing|free of|clear of|instead of|rather than)\b/.test(m[1]))) { hard.push(`the author said "${(f.original || f.normalized).slice(0, 50)}"`); break; }
    }
  }
  const has = (w) => lower.includes(String(w).toLowerCase());
  for (const nm of map.check.dressingNames || []) if (!nm.toLowerCase().split(/\s+/).filter((w) => w.length > 3).some(has)) soft.push(`added "${nm}" is missing`);
  if (map.check.atmosphereMedium && !(MEDIUM_WORDS[map.check.atmosphereMedium] || [map.check.atmosphereMedium]).some(has)) soft.push(`the ${map.check.atmosphereMedium} is missing`);
  const pal = map.check.palette || [];
  if (pal.length >= 2 && pal.filter((c) => c.toLowerCase().split(/\s+/).some((w) => w.length > 2 && has(w))).length < 2) soft.push('the palette is missing');
  return { hard, soft };
}
// Which of the shot map's own problems are hard (spec §1.1): the author's facts and tags, out-of-frame names,
// equipment, numbers; the rest (length, counts) are soft.
export const isHardProblem = (p) => /equipment word|is not kept|author's words|out of frame|^tag @|millimetre|contrast ratio|the author said|not in the author's scene|focus sentence|^length \d+ words/.test(p);

// The author's facts come from the director pass: a fact whose "original" words are not in what the author typed
// (or a picture tag's label) is not the author's — a picture's text cannot make itself an author fact.
export function authorFactsOnly(analysis, typed) {
  const src = String(typed || '').toLowerCase();
  const kept = [];
  const dropped = [];
  for (const f of analysis.facts) {
    const o = String(f.original || '').toLowerCase().trim();
    const ws = o.match(/[\p{L}\p{N}@_-]{3,}/gu) || [];
    const hit = ws.filter((w) => src.includes(w)).length;
    // Short facts ("add gun") must be there word for word; longer ones by most of their words.
    const ok = ws.length < 3 ? Boolean(o) && src.includes(o.replace(/[.!?]+$/, '')) : hit >= Math.ceil(ws.length * 0.6);
    if (ok) kept.push(f); else dropped.push(f);
  }
  analysis.facts = kept;
  return dropped;
}
