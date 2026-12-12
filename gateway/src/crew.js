// Crew v3.1 (docs/research/cinema-atlas/crew-spec-v3.md): Astra works like a film crew.
//   A  picture survey (per picture, no prompt text, cached) → B director pass (text; pictures only when needed)
//   → C1 DP+gaffer, C2 design, C3 atmosphere, C4 colour (in parallel, one shared brief) → this file merges them
//   under author > continuity > observation > department → resolveShot (shot-map.js) → writer → validator.
// Nothing here reaches the video model directly: the writer view does, and the validator checks the prompt.
import { pathsOf, pressureOf, accumulate, ATLAS } from './astra-light.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ShotMapError, BEARINGS, RADII, ELEVATIONS, LAYERS, REGIONS, frameDirection, EQUIPMENT, validateWritten, WASH_FOCUS, NAMED_FOCUS } from './shot-map.js';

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

// Story-claim words in the written prompt: the writer may not invent them (prose: "broken reflections" or "screen
// left" must not trip it). Nothing is added to the author's scene (Denis 7.12: no set dressing).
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
  // The director decides how dark or bright the frame is from the place pictures themselves (Codex x219 #2): a survey
  // has no overall brightness, so every place and background-piece picture is seen.
  for (const s of surveys) if (['place', 'background-piece'].includes(s.survey?.lockedRole)) need.add(s.tag);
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
    // "The windows are behind the camera, out of frame" says where a thing is, not that it is absent: its light may
    // still be written "from behind the camera" (R180 dry run v46, 8.12). Only an explicit no/without makes it negative.
    const placeOnly = /\b(?:behind the camera|out of (?:the )?(?:frame|shot|view)|off[- ]?(?:frame|screen))\b/i.test(`${f.original} ${f.normalized}`) && !neg.words.length && !neg.empty;
    f.polarity = !placeOnly && (want === 'negative' || (!want && (neg.words.length || neg.empty))) ? 'negative' : 'positive';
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
  const out = {
    intent: { beat: str(it.beat, 160), notice: str(it.notice, 160), change: str(it.change, 160) },
    // Stage B: the director's light wishes as typed intents (never prose); the light book turns them into EV claims.
    lightIntents: (() => { const li = r.lightIntents && typeof r.lightIntents === 'object' ? r.lightIntents : {}; return {
      faceOverBackground: pick(li.faceOverBackground, ['much-brighter', 'brighter', 'similar', 'darker', 'silhouette'], null),
      modelling: pick(li.modelling, ['flat', 'gentle', 'strong', 'severe'], null),
      backgroundReadability: pick(li.backgroundReadability, ['large-shapes-only', 'soft-detail', 'readable'], null),
      // How dark or bright the whole frame is (Denis 11.12, Codex x217): the director's decision per scene; the no-picture
      // light plan follows it, never the time of day.
      overallLevel: pick(li.overallLevel, ['low', 'mid', 'high'], null) }; })(),
    // KB mode: the director's own words for the light and the place layout (Codex x238).
    lightIdea: str(r.lightIdea, 400) || null, placeLayout: str(r.placeLayout, 300) || null,
    archetypes: strs(r.archetypes, 3, 50).filter((a) => archIds.has(a)),
    lightingSchool: /documentary|available/i.test(String(r.styles || '')) ? 'motivated' : pick(r.lightingSchool, ['motivated', 'manufactured'], 'motivated'),
    styles: strs(r.styles, 3, 40), styleParameters, colourRelationship: str(r.colourRelationship, 160) || null,
    crewTerms, needsVision: strs(r.needsVision, 6, 40),
    blocking: { subjectSpotEntityId: ids.has(bl.subjectSpotEntityId) ? bl.subjectSpotEntityId : null, standSpotId: str(bl.standSpotId, 40) || null, path: str(bl.path, 120) || null, gaze: str(bl.gaze, 80) || null },
    brief: {
      valueRelation: pick(brief.valueRelation, ['darker', 'brighter', 'equal'], null),
      palette: { physical: strs(palette.physical, 6, 30), protected: strs(palette.protected, 4, 30) },
      practicals: { existing: strs(pr.existing, 8, 40).filter((x) => ids.has(x)) },
      atmosphereIntent: { allowed: brief.atmosphereIntent?.allowed !== false, motivations: strs(brief.atmosphereIntent?.motivations, 4, 60) },
      surfaces: { wallValue: pick(brief.surfaces?.wallValue, VALUES, null), wet: brief.surfaces?.wet === true },
    },
  };
  // The director's library entry (checked against its decision when it answered) and the place's layout in this shot.
  const ws = r.wordingSelection && typeof r.wordingSelection === 'object' ? String(r.wordingSelection.entryId || '').trim() : '';
  out.wordingSelection = ws && LIBRARY.entries.some((e) => e.id === ws) ? { entryId: ws } : null;
  // Two or three large parts of the pictured place by their ids and frame regions (Codex x230 P2); checked in finishMap.
  const sigA = Array.isArray(r.placeSignature?.anchors) ? r.placeSignature.anchors : [];
  out.placeSignature = sigA.length ? { anchors: sigA.slice(0, 3).map((a) => ({ objectId: String(a?.objectId || '').trim().slice(0, 80), screenRegion: ['left', 'centre', 'right'].includes(a?.screenRegion) ? a.screenRegion : null })) } : null;
  // The brief's subject-vs-background value follows the director's own face-over-background wish (Codex x219 #3).
  const VR = { 'much-brighter': 'brighter', brighter: 'brighter', similar: 'equal', darker: 'darker', silhouette: 'darker' };
  if (out.lightIntents.faceOverBackground) out.brief.valueRelation = VR[out.lightIntents.faceOverBackground];
  return out;
}

// The brief every department reads (spec §2): one object, built in code from A, B and the author.
// The step-2 inventory facts of a source for the light department: its anchor, group, who says its state, whether it
// may be named at all (result-only = never a fixture), and where it is in this shot (spec step 2, Codex x135; the anchor
// was dropped here before — G5/G18).
function sourceExtra(m, portrait, sourceShots, subjectCoord = null) {
  const p = portrait?.sources?.find((s) => s.id === m.id);
  const shot = sourceShots?.[m.id];
  if (!p && !shot) return {};
  return {
    ...(p ? { anchor: p.anchor ? { relation: p.anchor.relation, objectId: p.anchor.objectId, words: p.anchor.words } : null, groupId: p.groupId, stateAuthority: p.stateAuthority, state: p.excludedByAuthor ? 'off' : p.state, renderPolicy: p.renderPolicy, ...(p.excludedByAuthor ? { authorExcluded: p.noReachReason } : {}) } : {}),
    // How its light reaches the subject (stage B): the paths of its emitting parts with their edge class, computed from
    // its family and the distances — the light department writes hardness only from these.
    ...(p ? { family: p.family || 'unknown', lightPaths: pathsOf(p, { subjectCoord, portrait }).map((x) => ({ part: x.part, edge: x.edge, lightsTargets: x.lightsTargets, ...(x.weak ? { weak: true } : {}) })) } : {}),
    ...(shot ? { shot: { visible: shot.visible, disposition: shot.disposition, frameRegion: shot.frameRegion } } : {}),
  };
}
export function productionBrief(analysis, director, { surveys = [], look = {}, aspect = null, portrait = null, sourceShots = null } = {}) {
  const locks = analysis.facts.map((f) => {
    const hit = director.crewTerms.find((t) => hasWord(`${f.original} ${f.normalized}`, t.alias));
    return { factId: f.id, block: f.block, polarity: f.polarity, text: f.normalized || f.original, ...(hit ? { visibleResult: hit.result } : {}) };
  });
  const visibleIds = new Set(analysis.shot.entities.filter((s) => s.frameState !== 'offFrame' && s.presence !== 'forbidden').map((s) => s.entityId));
  const palette = [...new Set([...director.brief.palette.physical, ...surveys.flatMap((s) => s.survey?.palette || [])])].slice(0, 8);
  const subjectAt = analysis.scene.entities.find((e) => e.id === analysis.shot.camera?.lookAtEntityId)?.sceneCoord || null;
  return {
    authorLocks: locks,
    continuity: { timeOfDay: analysis.scene.environment.timeOfDay, weather: analysis.scene.environment.weather, era: analysis.scene.environment.era || look.era || null, insideOutside: analysis.scene.environment.insideOutside, placeType: analysis.scene.environment.placeType },
    sourceGraph: analysis.scene.emitters.map((m) => ({ id: m.id, kind: m.kind, entity: m.entityId ? analysis.scene.entities.find((e) => e.id === m.entityId)?.name : null, sceneCoord: m.sceneCoord, coordMode: m.coordMode, state: m.state, colour: m.colour, ...(m.colourBy ? { colourBy: m.colourBy } : {}), size: m.size, authorLocked: m.source === 'user-text' , ...sourceExtra(m, portrait, sourceShots, subjectAt)})),
    entities: analysis.scene.entities.map((e) => { const s = analysis.shot.entities.find((x) => x.entityId === e.id); return { id: e.id, name: e.name, kind: e.kind, layer: s?.depthLayer || null, region: s?.screenRegion || null, inFrame: visibleIds.has(e.id), ...(s?.faceOrientation ? { faceOrientation: s.faceOrientation } : {}), finish: e.finish || null, value: e.value || null, surfaceIds: e.surfaceIds }; }),
    camera: analysis.shot.camera, focus: analysis.shot.focus, ...(aspect ? { frameFormat: aspect } : {}),
    valueRelation: director.brief.valueRelation,
    palette: { physical: palette, protected: director.brief.palette.protected },
    practicals: director.brief.practicals,
    atmosphereIntent: director.brief.atmosphereIntent,
    surfaces: director.brief.surfaces,
    blocking: director.blocking, intent: director.intent, lightIntents: director.lightIntents || null, ...(director.lightIdea ? { lightIdea: director.lightIdea } : {}),
    lightingSchool: director.lightingSchool,
    // Stage B (Codex x158): the director's light prose (key hardness, fill, separation, background) is not passed on —
    // the light department alone owns light results; kinds of places (archetypes) are not passed to the departments (D14).
    styles: director.styles, styleParameters: Object.fromEntries(Object.entries(director.styleParameters).filter(([k]) => DIRECTOR_KEEPS.includes(k)).map(([k, v]) => [k, v.value])),
  };
}
// What of the director's style parameters other passes may see (stage B): contrast and colour intent only.
export const DIRECTOR_KEEPS = ['contrast', 'colour'];
// Surface materials are observations, never palette words (Gate 1: "cream plaster" lifted the background).
const SURFACE_MATERIALS = /\b(?:plaster|stucco|concrete|tiles?|tiled|stone|brick|marble|paint(?:ed)?|wallpaper|walls?|plasterwork|render|drywall)\b/gi;
export const paletteWords = (p) => String(p || '').replace(SURFACE_MATERIALS, ' ').replace(/\s+/g, ' ').trim();
// Only the archetypes the director chose, with the department's own columns (keeps each prompt short).
export function archetypeSlice(ids, cols) {
  return PRODUCTION.archetypes.filter((a) => ids.includes(a.id)).map((a) => Object.fromEntries([['id', a.id], ['name', a.name], ...cols.filter((c) => a[c]).map((c) => [c, a[c]])]));
}

// ── C1..C4 normalisers ────────────────────────────────────────────────────────────────────────────────────────────
const AUDIT = {
  C1: ['source-hierarchy', 'modelling', 'separation', 'exposure', 'practicals-reflections', 'motion', 'discretionary'],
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
// Returns { atmosphere, colour, surfaces (rain only), dropped }.
const DIRECTION_RE = /\b(?:from (?:the )?(?:left|right|above|below|behind|front)|frame (?:left|right)|backlit|rim|edge light|shadow side|reflection|reflects|glow(?:s|ing)? (?:on|from)|beam|shaft)\b/i;
const BEAM_RE = /\b(?:beam|beams|shaft|shafts|rays?|streaks?|god rays|volumetric)\b/i;
// Atmosphere only from the author's words — weather, an action, or the medium itself (Denis 7.12). Never from the
// kind of place ("a café has haze"), and no automatic paling of far things: glossy looks keep clean, bright air.
// \b is ASCII-only even in u-mode: Cyrillic words need letter lookarounds.
const W = (alts) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts})(?![\\p{L}\\p{N}])`, 'iu');
const ATMOS_REASON = {
  rain: W('rain\\p{L}*|drizzle|showers?|downpour|storm\\p{L}*|дожд\\p{L}*|ливень|ливн\\p{L}*'),
  'wet-down': W('rain\\p{L}*|wet|puddles?|мокр\\p{L}*|луж\\p{L}*|дожд\\p{L}*'),
  fog: W('fog\\p{L}*|mist\\p{L}*|туман\\p{L}*|мгл\\p{L}*'),
  haze: W('haz\\p{L}*|fog\\p{L}*|mist\\p{L}*|smog|smok\\p{L}*|дымк\\p{L}*|туман\\p{L}*|смог'),
  smoke: W('smok\\p{L}*|fire|burn\\p{L}*|explo\\p{L}*|cigar\\p{L}*|дым\\p{L}*|огон\\p{L}*|огн\\p{L}*|пожар\\p{L}*|взрыв\\p{L}*|гори\\p{L}*'),
  dust: W('dust\\p{L}*|sand\\p{L}*|car (?:drives|passes|speeds)\\p{L}*|drives? (?:past|by|off)|trucks?|gallop\\p{L}*|explo\\p{L}*|пыл\\p{L}*|песо?к\\p{L}*|проезжа\\p{L}*|проехал\\p{L}*|взрыв\\p{L}*'),
  steam: W('steam\\p{L}*|boil\\p{L}*|kettle|simmer\\p{L}*|hot (?:soup|bath|shower)|cooking|пар(?:ит|ом|а)?|кип\\p{L}*|чайник\\p{L}*|дымящ\\p{L}*'),
  breath: W('frost\\p{L}*|freez\\p{L}*|cold (?:air|morning|night)|winter|snow\\p{L}*|мороз\\p{L}*|холод\\p{L}*|зим\\p{L}*|снег\\p{L}*'),
  ash: W('ash\\p{L}*|fire|burn\\p{L}*|volcan\\p{L}*|пепел\\p{L}*|пожар\\p{L}*'),
};
export function mergeCrew(analysis, director, brief, { atmos = null, colour = null, userText = '' } = {}) {
  const dropped = [];
  const negatives = analysis.facts.filter((f) => f.polarity === 'negative');
  const authorText = `${userText} ${analysis.facts.map((f) => `${f.original} ${f.normalized}`).join(' ')} ${brief.continuity.weather || ''}`.toLowerCase();
  const vetoed = (text) => negatives.find((f) => (f.neg?.words || []).some((w) => hasWord(text, w)));
  const surfaces = [];

  let atmosphere = null;
  if (atmos && atmos.medium !== 'none') {
    const no = vetoed(atmos.medium) || (atmos.medium === 'haze' && (vetoed('smoke') || vetoed('haze'))) || (atmos.medium === 'wet-down' && vetoed('wet'));
    const fromWords = (ATMOS_REASON[atmos.medium] || /$^/).test(authorText);
    if (no) dropped.push({ by: 'atmosphere', what: atmos.medium, why: `the author said "${(no.original || no.normalized).slice(0, 50)}"` });
    else if (!fromWords) dropped.push({ by: 'atmosphere', what: atmos.medium, why: 'the prompt gives no weather, action or word for it' });
    else {
      let result = atmos.result;
      const zones0 = atmos.zones;
      const em = atmos.revealedByEmitterId ? analysis.scene.emitters.find((m) => m.id === atmos.revealedByEmitterId && m.state === 'on') : null;
      const fd = em ? frameDirection(em.sceneCoord, analysis.shot.camera.coord, { subject: analysis.scene.entities.find((e) => e.id === analysis.shot.camera.lookAtEntityId)?.sceneCoord, mode: em.coordMode }) : null;
      const behindOrSide = fd?.rel != null && Math.abs(fd.rel) < 112.5;
      if (result && BEAM_RE.test(result) && !behindOrSide) { dropped.push({ by: 'atmosphere', what: 'visible beams', why: 'no light from behind or the side to show them' }); result = null; }
      const zones = Object.entries(zones0).filter(([, v]) => v && !(BEAM_RE.test(v) && !behindOrSide)).map(([k, v]) => `${k === 'near' ? 'near the camera' : k === 'middle' ? 'around the subject' : 'far behind'}: ${v}`);
      atmosphere = { medium: atmos.medium, result: result || null, zones: zones.slice(0, 3), physics: atmos.physics, reason: 'author' };
      // Rain wets the ground outdoors only: an interior stays dry (the rain is outside its windows; R90L dry run 8.12).
      if (atmos.medium === 'rain' && !vetoed('wet') && analysis.scene.environment.insideOutside !== 'interior') surfaces.push({ change: 'wet from the rain', result: 'wet ground and surfaces catch broken reflections' });
    }
  }

  // C4 colour: words only; colours the scene has; no directions, objects or reflections.
  let col = null;
  if (colour) {
    const allowed = new Set([...brief.palette.physical, ...brief.palette.protected, authorText, ...analysis.scene.entities.map((e) => e.name), ...analysis.scene.emitters.filter((m) => m.colourBy === 'director').map((m) => m.colour)].join(' ').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));
    const keep = (v, k) => { if (!v) return null; if (DIRECTION_RE.test(v)) { dropped.push({ by: 'colour', what: `${k}: ${v}`, why: 'a grade cannot make light directions or reflections' }); return null; } return vetoed(v) ? null : v; };
    const paletteUse = colour.paletteUse.filter((c) => { const ok = c.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2).every((w) => allowed.has(w) || /^(?:warm|cool|deep|pale|soft|neutral|dark|light|muted|rich|clean|dirty|natural|skin|tones?|whites?|blacks?|near|subdued|faint|slight|bright|dim|low|high|dusty|burnt|warmish|coolish|greyish|grayish)$/.test(w)); if (!ok) dropped.push({ by: 'colour', what: c, why: 'a colour the scene does not have' }); return ok; });
    col = { curve: keep(colour.curve, 'curve'), blacks: keep(colour.blacks, 'blacks'), highlights: keep(colour.highlights, 'highlights'), skin: keep(colour.skin, 'skin'), finish: keep(colour.finish, 'finish'),
      palette: [...new Set(paletteUse.map((p) => { const w = paletteWords(p); if (w !== p) dropped.push({ by: 'colour', what: `palette: ${p}`, why: 'a surface material is not a colour (kept as its colour words)' }); return w; }).filter(Boolean))] };
  }
  return { surfaces, atmosphere, colour: col, dropped };
}

// The writer view and the checks gain the crew's results (spec §4.9, §5).
// Auto-direct with the Seedance knowledge base (Denis 11.12, Codex x237): the writer view carries facts and the crew's
// own words; code writes no light or place sentence and deletes nothing a department or the director decided — a doubt
// becomes an advisory the Seedance specialist weighs.
export function finishMapKb(map, merged, director, analysis, { exposure = null, lightingIntent = null, raw = null } = {}) {
  const v = map.writerView;
  const advisories = [];
  // The author's crew words become their look (R3: a translation of the author's own fact).
  // The author's crew words stay as written; their meaning is carried beside them (Codex x238): the writer writes the look,
  // never the crew word.
  if (director.crewTerms.length) v.crewWordMeaning = director.crewTerms.map((c) => ({ authorWord: c.alias, looksLike: c.result, neverWrite: [c.alias, ...c.forbidden] }));
  v.surfaces = merged.surfaces.map((s) => s.result);
  // What the old merge took out of a department's answer is kept as the department's proposal with the code's doubt;
  // only an author's negative removes it (Codex x238).
  for (const d of merged.dropped || []) if (!/^the author said/.test(d.why)) advisories.push(`The ${d.by} department proposed ${d.what}; code doubt: ${d.why}. Use it if it serves this shot.`);
  if (raw?.atmos && raw.atmos.medium !== 'none' && !merged.atmosphere && !(merged.dropped || []).some((d) => d.by === 'atmosphere' && /^the author said/.test(d.why))) v.atmosphereProposal = { medium: raw.atmos.medium, result: raw.atmos.result || null, zones: raw.atmos.zones || null };
  // Depth of field as facts, not a sentence (the old focus sentence followed another tool's guide).
  if (v.focus) { const s0 = String(v.focus.sentence || ''); v.focus = { target: v.focus.target, mode: v.focus.mode, depthOfField: /^deep focus/i.test(s0) ? 'deep: near and far sharp' : /^focus holds/i.test(s0) ? 'deep, the nearest and farthest things slightly soft' : /^aperture wide open/i.test(s0) ? 'very shallow (wide aperture)' : /^shallow/i.test(s0) ? 'shallow' : /^natural depth/i.test(s0) ? 'natural' : 'subject sharp' }; }
  // Which proven blur case this shot is (Denis 12.12): the shot map's physics decides it, the specialist writes the
  // proven wording from the KB/grammar word for word, the code writes no sentence. "wash": nothing the author named
  // behind the subject; "named": the author named things there (never "dissolves", 12.45).
  const focusRaw = String(map.check?.focusSentence || '');
  const blurCase = focusRaw.includes(WASH_FOCUS) ? 'wash' : focusRaw.includes(NAMED_FOCUS) ? 'named' : null;
  // The proven sentence's own opening ("Aperture wide open, thin focus", "Shallow focus", …), as the shot map wrote it.
  const opening = blurCase ? focusRaw.split(':')[0].trim() : null;
  if (v.focus && blurCase) { v.focus.background = blurCase; v.focus.provenOpening = opening; }
  const blurPics = [];
  for (const r of v.references || []) {
    if (!r.asBackground) continue;
    r.outOfFocusBackground = true;
    if (/Its light and time of day come from this shot/.test(r.asBackground)) r.lightFromThisShot = true;
    if (r.role === 'place' && !/camera viewpoint, composition/.test(r.asBackground)) r.keepPictureView = true;
    blurPics.push({ tag: r.tag, role: r.role, keepPictureView: Boolean(r.keepPictureView), lightFromThisShot: Boolean(r.lightFromThisShot) });
    delete r.asBackground;
  }
  if (map.check) {
    // The place's own things behind the focus that the author did not name and the subject does not rest on: never
    // listed under a strong blur (a list redraws the picture sharp: 12.44, Gates 2b-2d). Not checked: every light
    // source (a visible one is named once as a source, Codex x257), the place itself (its name is the slot of the
    // proven sentences), surfaces and the room's shell (wall, floor, ceiling).
    const lampIds = new Set((analysis.scene.emitters || []).map((m) => m.entityId).filter(Boolean));
    const notListed = new Set(analysis.scene.entities.filter((e) => lampIds.has(e.id) || e.id === analysis.scene.environment?.placeObjectId || e.kind === 'surface' || e.kind === 'light-fixture').map((e) => e.name.toLowerCase()));
    // Large parts of the place may be said once with their screen side (proven rule 29): only small contents count.
    const kindOf = new Map(analysis.scene.entities.map((e) => [e.name.toLowerCase(), e.kind]));
    const quiet = blurCase ? (map.check.quietNames || []).filter((n) => !notListed.has(n) && ['prop', 'product', 'animal', 'person'].includes(kindOf.get(n))) : [];
    map.check.provenBlur = (blurCase || blurPics.length) ? { focus: blurCase, opening, pictures: blurPics, quiet, timeOfDay: analysis.scene.environment?.timeOfDay || null } : null;
  }
  if (map.check) map.check.focusSentence = null;
  if (merged.atmosphere) v.atmosphere = { medium: merged.atmosphere.medium, result: merged.atmosphere.result, zones: merged.atmosphere.zones, physics: merged.atmosphere.physics };
  if (merged.colour) { const c = merged.colour; v.colour = { palette: c.palette.slice(0, 5), contrast: c.curve || null, skin: c.skin || null, ...(c.blacks ? { shadows: c.blacks } : {}), ...(c.highlights ? { highlights: c.highlights } : {}), ...(c.finish ? { finish: c.finish } : {}) }; }
  if (exposure?.status === 'use' && exposure.result) v.exposure = exposure.result;
  if (lightingIntent) v.lightingIntent = lightingIntent;
  // Things the coarse camera estimate puts out of the frame: a doubt, never a deletion.
  const off = new Set((map.check.offNames || []).map((n) => String(n).toLowerCase().replace(/^(?:the|a|an) /, '')));
  const crewText = [lightingIntent, ...(v.lightingResults || []).flatMap((l) => l.results || []), v.colour?.shadows, v.colour?.highlights, v.exposure, v.atmosphere?.result].filter(Boolean).join(' ').toLowerCase();
  for (const n of off) if (n.length > 3 && hasWord(crewText, n)) advisories.push(`The crew mentions "${n}", which the coarse frame estimate puts outside this frame — the estimate may be wrong; keep it only if the camera sees it.`);
  // The light sources of this shot as facts: state, colour, where they are, whether the frame shows them.
  const F = map.debug?.F || 0;
  const states = new Map((map.debug?.items || []).map((x) => [x.id, { state: x.state, region: x.region || null, behind: Boolean(x.z?.[0] > F) }]));
  v.sources = analysis.scene.emitters.map((m, i) => {
    const e = m.entityId ? analysis.scene.entities.find((x) => x.id === m.entityId) : null;
    const st = m.entityId ? states.get(m.entityId) : null;
    const placed = m.placed ? { by: 'director', visibility: m.placed.mode, region: m.placed.region || null, heightVsHead: m.placed.heightVsHead || null, frameShare: m.placed.frameShare || null } : null;
    return { id: `S${i + 1}`, name: e?.name || m.kind, kind: m.kind, state: m.state, colour: m.colour || null, ...(m.anchor ? { where: m.anchor } : {}),
      inThisFrame: !m.entityId ? 'light only, never drawn' : st ? (st.state === 'visible' ? `visible${st.region ? ` at ${st.region}` : ''}${st.behind ? ', behind the focus' : ''}` : 'out of frame (estimate)') : 'unknown',
      from: m.source === 'user-text' ? 'author' : m.source === 'reference-observation' ? 'place picture' : m.placementId ? 'director' : 'inferred', ...(placed ? { placed } : {}) };
  });
  // The director's place layout, as given, with the estimate's doubt beside it.
  const sig = director?.placeSignature?.anchors || [];
  if (sig.length) {
    v.placeLayout = sig.map((a) => { const e = analysis.scene.entities.find((x) => x.id === a.objectId); const st = states.get(a.objectId); if (e && st && st.state !== 'visible') advisories.push(`The director puts ${e.name} at frame ${a.screenRegion}; the coarse frame estimate does not see it in this frame.`); return e ? { part: e.name, at: a.screenRegion } : null; }).filter(Boolean);
  }
  v.intent = { notice: director.intent.notice || null, beat: director.intent.beat || null };
  v.director = { lightIdea: director.lightIdea || null, placeLayout: director.placeLayout || null, lightIntents: director.lightIntents || null, styleParameters: Object.fromEntries(Object.entries(director.styleParameters || {}).map(([k, x]) => [k, x?.value ?? x])) };
  if (advisories.length) v.advisories = advisories;
  // The objective checks keep their inputs (author facts, negatives, allowed words).
  for (const f of map.check.facts.concat(map.check.allFacts || [])) {
    const words = director.crewTerms.flatMap((c) => [c.alias, ...c.forbidden]).map((w) => w.toLowerCase());
    f.terms = (f.terms || []).filter((t) => !words.some((w) => t.toLowerCase().includes(w) || w.includes(t.toLowerCase())));
    f.own = (f.own || []).filter((t) => !words.some((w) => t.toLowerCase().includes(w) || w.includes(t.toLowerCase())));
  }
  const crewWords = new Set(director.crewTerms.flatMap((c) => [c.alias, ...c.forbidden]).map((w) => w.toLowerCase()));
  const authorAll = (map.check.allFacts || []).map((f) => `${f.original} ${f.normalized}`).join(' ');
  map.check.allowedWords = FORBIDDEN.filter((w) => !crewWords.has(w) && hasWord(authorAll, w));
  // "Close to the lens", "looks into the lens": camera words the official Seedance guides use, not equipment (EV dry run 11.12).
  map.check.allowedWords.push('lens', 'lenses');
  map.check.negatives = analysis.facts.filter((f) => f.polarity === 'negative');
  map.check.sceneNames = analysis.scene.entities.map((e) => e.name.toLowerCase());
  map.check.lightPlan = [];
  // Only what backs a light claim: the author's words and the sources on (or uncertain) in this shot (Codex x239).
  const OFF_WORDS = /\b(?:off|unlit|switched off|turned off|dark|not lit|no light)\b/i;
  map.check.sourceVocab = [analysis.facts.filter((f) => f.polarity !== 'negative' && !OFF_WORDS.test(`${f.original} ${f.normalized}`)).map((f) => `${f.original} ${f.normalized}`).join(' '), ...analysis.scene.emitters.filter((m) => m.state !== 'off').map((m) => { const e = m.entityId ? analysis.scene.entities.find((x) => x.id === m.entityId) : null; return `${e?.name || ''} ${m.kind || ''} ${m.family || ''}`; }), ...(v.sources || []).filter((x) => x.state !== 'off').map((x) => `${x.name} ${x.kind}`)].join(' ');
  map.check.sourceList = (v.sources || []).map((x) => ({ id: x.id, state: x.state, text: `${x.name} ${x.kind}`.toLowerCase() }));
  map.crew = { archetypes: director.archetypes, school: director.lightingSchool, surfaces: merged.surfaces, atmosphere: merged.atmosphere, colour: merged.colour, dropped: merged.dropped, advisories };
  return map;
}

// The proven blur set (proven-rules 1-4; Denis 12.12): written word for word with only the slots changed, and no list
// of the place's own things behind the subject. A miss asks for one rewrite; it never refuses a prompt.
export const PROVEN_PLACE = { place: 'it keeps its layout, materials and colours, but in this shot it is the out-of-focus background.', piece: 'it keeps its shape, materials and colours, but in this shot it is out of focus.' };
const reEsc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normText = (t) => String(t || '').normalize('NFKC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
// The exact References line of one picture: only the tag and what the picture is may vary (Codex x257).
export function provenPlaceLine(p) {
  const tag = `@${String(p.tag).replace(/^@/, '')}`;
  const job = p.role === 'background-piece'
    ? `${PROVEN_PLACE.piece} Do not take its depth of field or edge sharpness; re-render it behind the focal plane.`
    : `${PROVEN_PLACE.place} Do not take its ${p.keepPictureView ? '' : 'camera viewpoint, composition, '}depth of field or edge sharpness; re-render it behind the focal plane.`;
  // One whole entry (Codex x258): it starts the line or follows the block label or another entry's full stop, nothing
  // stands between the tag and "is", and it ends the entry — with the light/time sentence only when FACTS ask for it.
  const suffix = ' Its light and time of day come from this shot.';
  return new RegExp(`(?:^|\\n|References:\\s*|[.;]\\s+)${reEsc(tag)}(?![\\w]) is [^.:\\n]{1,80}: ${reEsc(job)}${p.lightFromThisShot ? reEsc(suffix) : `(?!${reEsc(suffix)})`}[ \\t]*(?=\\n|$|@)`, 'i');
}
export const PROVEN_WASH = 'lies beyond the focal plane and dissolves into large, unreadable soft shapes with round bokeh; the background blur stays the same through the whole shot';
export const PROVEN_NAMED = 'lies beyond the focal plane, its details unreadable; the background blur stays the same through the whole shot';
const DAY_RE = /\b(?:morning|daytime|daylight|midday|noon|afternoon|sunlight|sunlit|by day)\b/i;
export function provenBlurCheck(prompt, map) {
  const pb = map?.check?.provenBlur;
  if (!pb) return [];
  const out = [];
  const lines = String(prompt || '').normalize('NFKC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[ \t]+/g, ' ');
  const flat = normText(prompt);
  let rest = flat;
  for (const p of pb.pictures || []) {
    const re = provenPlaceLine(p);
    const m = re.exec(lines);
    if (!m) out.push(`the proven ${p.role === 'background-piece' ? 'background-piece' : 'place'} line for @${String(p.tag).replace(/^@/, '')} is not written word for word${p.keepPictureView ? ' (without "camera viewpoint, composition, ": the author asks for the picture\'s view)' : ''}${p.lightFromThisShot ? ' (ending with "Its light and time of day come from this shot.")' : ''} — grammar: Proven blur set; swap only the [bracketed] slots`);
    else rest = rest.replace(normText(m[0]).trim().replace(/^References:\s*/, ''), ' ');
  }
  // The whole December sentence (181 clips): its opening, the subject sharp, "everything behind …", the tail.
  const focusRe = (tail) => new RegExp(`${pb.opening ? reEsc(pb.opening) : '[A-Z][^.:;]{2,40}'}: [^.:;\\n]{1,60} is sharp(?:, especially [^.;:]{1,30})?; everything behind [^.;:\\n]{1,60} ${reEsc(tail)}`, 'i');
  if (pb.focus === 'wash' && !focusRe(PROVEN_WASH).test(flat)) out.push(`the proven focus sentence is not written word for word: "${pb.opening || 'Aperture wide open, thin focus'}: [the woman] is sharp[, especially the eyes]; everything behind [the woman] ${PROVEN_WASH}."`);
  if (pb.focus === 'named') {
    if (!focusRe(PROVEN_NAMED).test(flat)) out.push(`the proven focus sentence is not written word for word: "${pb.opening || 'Aperture wide open, thin focus'}: [the woman] is sharp[, especially the eyes]; everything behind [the woman] ${PROVEN_NAMED}."`);
    if (/\bdissolv/i.test(flat)) out.push('"dissolves" with things the author named behind the subject: it erases them (12.45) — use the named form');
  }
  // The night background-by-light sentence is never for a day shot (grammar; Codex x257).
  // Day from the scene's own fact (Codex x258); the prompt's words only when the scene has none.
  const tod = String(pb.timeOfDay || '');
  const isDay = tod ? /\b(?:day|daytime|morning|noon|midday|afternoon|daylight|sunny)\b/i.test(tod) && !/\b(?:night|evening|dusk|twilight)\b/i.test(tod) : DAY_RE.test(flat) && !/\b(?:night|evening|dusk)\b/i.test(flat);
  if (/\bfalls darker than\b[^.]*\binto near-black edges\b/i.test(flat) && isDay) out.push('the night background sentence ("… falls darker than her face … into near-black edges") in a day shot: by day the background is not darker than the face');
  for (const sent of [PROVEN_WASH, PROVEN_NAMED]) rest = rest.split(sent).join(' ');
  const lower = rest.toLowerCase();
  const listed = (pb.quiet || []).filter((n) => {
    const w = normText(n).toLowerCase().replace(/^(?:the|a|an) /, '').split(/\s+/).pop();
    if (!w || w.length < 3) return false;
    const stems = [...new Set([w, w.replace(/(?<!s)s$/, ''), w.replace(/es$/, ''), w.replace(/ies$/, 'y'), w.replace(/ves$/, 'f')])].filter((x) => x.length > 2);
    return stems.some((x) => new RegExp(`(?<![\\p{L}])${reEsc(x)}(?:s|es)?(?![\\p{L}])`, 'iu').test(lower));
  });
  if (listed.length) out.push(`the place's own things behind the subject are listed (${listed.slice(0, 4).join(', ')}): under the strong blur do not name them — describe that background by its light; name only what the subject rests on and, once, a light source FACTS show in the frame`);
  return out;
}

// Only objective problems stop a prompt (Codex x237 §5): the author's facts and words, picture tags, equipment words,
// internal ids, the length limit and the author's negatives. Everything else the old checks found is an advisory.
const OBJECTIVE = /^invented light source|^light from a source that is off|^unknown source id|^equipment word|^tag @.* missing|over the 500 limit|the author's words are not kept|the author's [a-z]+ is not kept|^the author said|^internal id|^no JSON answer/;
export function objectiveCheck(prompt, map, { tags = [], userText = '', sentenceMap = null } = {}) {
  const okWords = new Set(map.check.allowedWords || []);
  const all = [...validateWritten(prompt, map, { tags }).filter((p) => { const m = /^equipment word "(.+)"$/.exec(p); return !m || !okWords.has(m[1].toLowerCase()); }), ...(() => { const r = validateCrew(prompt, map, { userText }); return [...r.hard, ...r.soft]; })()];
  // No light source the scene does not have (Codex x238-x240): every light claim of a kind of source must be backed by
  // the author's positive words or a source that is on in this shot; a sentence's cited sources (map[].sources) must
  // exist and not be off. Absence is read only next to the matched phrase ("no candles", "the lamps are off").
  const vocab = String(map.check.sourceVocab || '').toLowerCase();
  const list = map.check.sourceList || [];
  const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const entries = (sentenceMap || []).map((m) => ({ key: norm(m.sentence), sources: Array.isArray(m.sources) ? m.sources : [] }));
  // Every cited id, matched to a prompt sentence or not (Codex x242).
  for (const m of sentenceMap || []) for (const id of Array.isArray(m.sources) ? m.sources : []) {
    const x = list.find((y) => y.id === String(id));
    if (!x) all.push(`unknown source id "${String(id).slice(0, 12)}" in the map: cite only FACTS sources ids`);
    else if (x.state === 'off' && !/\b(?:off|unlit|dark|not lit|switched off|turned off)\b/i.test(String(m.sentence || ''))) all.push(`light from a source that is off: the map sentence "${String(m.sentence || '').slice(0, 60)}" cites ${x.id}, which is off in this shot`);
  }
  for (const sn of String(prompt).replace(/^[A-Z][a-z]+:\s*/gm, '').split(/(?<=[.!?;])\s+|\n+/)) {
    const entry = entries.find((m) => m.key && (norm(sn).includes(m.key) || m.key.includes(norm(sn))));
    const cited = (entry?.sources || []).map((id) => list.find((x) => x.id === String(id)));
    if (!vocab) continue;
    for (const [claim, allow] of SOURCE_CLASSES) {
      const re = new RegExp(claim.source, 'gi');
      for (const m of sn.matchAll(re)) {
        const before = sn.slice(Math.max(0, m.index - 40), m.index); const after = sn.slice(m.index + m[0].length, m.index + m[0].length + 40);
        if (/\b(?:no|not|never|without|nor|any)\s+(?:[\w-]+\s+){0,2}$/i.test(before) || /^\W*(?:[\w-]+\s+){0,3}(?:is|are|stays?|remains?)\s+(?:off|unlit|dark|out)\b/i.test(after) || /^\s*(?:is|are)\s+not\b/i.test(after)) continue;
        if (!allow.test(vocab) && !cited.some((x) => x && x.state !== 'off' && allow.test(x.text))) all.push(`invented light source "${m[0]}": no such source is on in this shot (author words, pictures, scene) — use only the scene's sources`);
        else if (!entry || !cited.length) all.push(`the sentence with "${m[0]}" cites no source in the map (map[].sources)`);
      }
    }
  }
  return { hard: [...new Set(all.filter((p) => OBJECTIVE.test(p)))], soft: [...new Set(all.filter((p) => !OBJECTIVE.test(p)))] };
}
const SOURCE_CLASSES = [
  [/\bmoon(?:light|lit|beams?)?\b/i, /\bmoon/],
  [/\bsun(?:light|lit|shine|beams?|rays?)?\b/i, /\b(?:sun\w*|day|days|daytime|daylight|noon|midday|morning|afternoon|sky|outdoor\w*|exterior)\b/],
  [/\bwindow ?light\b|\blight (?:through|from|of) the windows?\b|\bwindows? (?:glow|light)s?\b/i, /\bwindows?\b/],
  [/\bneon\b/i, /\bneon\b/],
  [/\bcandle(?:s|light|lit)?\b/i, /\bcandle/],
  [/\bfire(?:light|place)?\b|\bflames?\b/i, /\b(?:fire\w*|flames?|campfire|bonfire|hearth|stove)\b/],
  [/\blamps?\b|\blamplight\b/i, /\b(?:lamps?|lamplight|pendants?|fixtures?|bulbs?|sconces?|chandeliers?|lanterns?|light fittings?|ceiling lights?)\b/],
  [/\blanterns?\b/i, /\blanterns?\b/],
  [/\bheadlights?\b|\bheadlamps?\b/i, /\b(?:headlights?|headlamps?|cars?|vehicles?|trucks?|motorbikes?)\b/],
  [/\bstreet ?(?:lights?|lamps?)\b/i, /\bstreet ?(?:lights?|lamps?)\b/],
  [/\bscreen (?:glow|light)\b|\blight (?:from|of) the (?:phone|screen|monitor|tv|laptop)\b|\b(?:phone|screen|monitor|tv|laptop)(?:'s)? glow\b/i, /\b(?:phones?|smartphones?|laptops?|tablets?|computers?|tv|television|monitors?|screens?)\b/],
  [/\b(?:neon|lit|glowing|illuminated) signs?\b/i, /\bsigns?\b/],
  [/\bchandeliers?\b/i, /\bchandeliers?\b/], [/\bsconces?\b/i, /\bsconces?\b/], [/\b(?:bare )?bulbs?\b/i, /\b(?:bulbs?|lamps?|fixtures?|pendants?)\b/],
  [/\btorch(?:es|light)?\b|\bflashlights?\b/i, /\b(?:torch\w*|flashlights?)\b/], [/\bspot ?lights?\b/i, /\bspot ?lights?\b/], [/\bsky ?lights?\b/i, /\bsky ?lights?\b/],
];

export function finishMap(map, merged, director, analysis, { exposure = null, modelling = null } = {}) {
  const v = map.writerView;
  // A night plan that replaces the place's layer is known before the crew lines are filtered, so the place said only by
  // its light is a hidden name for them too (Codex x169). lightPlan is pure; it is computed again below with the result.
  // The place becomes a wash only with a library entry the director selected that does it (Codex x231).
  if (lightPlan(v, analysis, { selection: director?.wordingSelection || null })?.replacesLayer) placeAsWash(v, map.check, analysis);
  // The place's signature (Codex x230 P2, Gate 1g A_1 lost the café): two or three large parts of the pictured place the
  // director chose, where they sit in this frame — said once, word for word; small contents stay quiet.
  const sig = placeSignature(director?.placeSignature, analysis, map, v);
  if (sig?.why) map.warnings = [...(map.warnings || []), { id: 'place-signature-dropped', note: `${sig.sentence ? 'Part of the director\'s place layout was left out' : 'The director\'s place layout was not written'}: ${sig.why}.` }];
  if (sig?.sentence) {
    v.placeSignature = sig.sentence;
    const keep = new Set(sig.names);
    map.check.quietNames = (map.check.quietNames || []).filter((n) => !keep.has(n));
  }
  // A crew line that names a thing out of frame, or a thing of a layer said only by its colours, is not passed on:
  // the first is a hard error in the check, the second breaks the byColour rule (8.12).
  // Whole words only ("door" is not in "outdoor"); no atmosphere word unless the atmosphere was kept (Codex x116).
  const hidden = [...(map.check.offNames || []), ...(map.check.quietNames || []), ...(v.layers || []).filter((l) => l.byColour).flatMap((l) => l.names)].map((n) => String(n).toLowerCase().replace(/^(?:the|a|an) /, '')).filter((n) => n.length > 1);
  // A thing out of frame is not named by its head noun either ("the counter" for an off-frame "service counter", dry run
  // 11.12), unless something the shot shows, or the place itself, goes by that word.
  {
    const shownNames = (map.debug?.items || []).filter((x) => x.state === 'visible').map((x) => String(analysis.scene.entities.find((e) => e.id === x.id)?.name || '').toLowerCase());
    const placeWord = String(analysis.scene.environment?.placeType || '').toLowerCase();
    for (const nm of map.check.offNames || []) {
      const head = String(nm).toLowerCase().replace(/^(?:the|a|an) /, '').split(/\s+/).pop();
      if (head && head.length > 3 && head !== String(nm).toLowerCase().replace(/^(?:the|a|an) /, '') && !hasWord(placeWord, head) && !shownNames.some((n) => hasWord(n, head)) && !hidden.includes(head)) hidden.push(head);
    }
  }
  const air = merged.atmosphere ? null : /\b(?:haze|hazy|mist|misty|fog|foggy|smoke|smoky|dust|dusty|steam|rain)\b/i;
  const dropped = merged.dropped || (merged.dropped = []);
  const pass = (t, by, k) => {
    if (!t) return null;
    const nm = hidden.find((n) => hasWord(t, n));
    const why = nm ? `it names ${nm}, which the shot does not show by name` : air?.test(t) ? 'atmosphere the scene does not have' : null;
    if (why) { dropped.push({ by, what: `${k}: ${t}`, why }); return null; }
    return t;
  };
  // Crew words: the writer gets the look, never the word (R3).
  const fix = (t) => { let s = String(t || ''); for (const c of director.crewTerms) s = s.replace(new RegExp(esc(c.alias), 'ig'), 'light'); return s; };
  if (director.crewTerms.length) {
    v.authorLight = v.authorLight.map(fix).concat(director.crewTerms.map((c) => `It looks like this: ${c.result}`));
    v.sceneFacts = v.sceneFacts.map(fix);
    v.style.facts = v.style.facts.map(fix);
  }
  v.surfaces = merged.surfaces.map((s) => s.result);
  if (merged.atmosphere) v.atmosphere = { medium: merged.atmosphere.medium, result: merged.atmosphere.result, zones: merged.atmosphere.zones, physics: merged.atmosphere.physics };
  // Colour in one short line for the writer: palette, contrast, skin; a finish only when there is one (7.12 dry run:
  // five colour sentences made 400-word prompts).
  if (merged.colour) {
    const c = merged.colour;
    const finish = c.finish && !/\b(?:no|without|clean|none)\b/i.test(c.finish) ? c.finish : null;
    // Shadows and highlights (8.12: they were counted and dropped — "shaded foliage stays deep green").
    const blacks = pass(c.blacks, 'colour', 'blacks');
    const highlights = pass(c.highlights, 'colour', 'highlights');
    const fin = pass(finish, 'colour', 'finish');
    v.colour = { palette: c.palette.slice(0, 4), contrast: pass(c.curve, 'colour', 'curve'), skin: pass(c.skin, 'colour', 'skin'), ...(blacks ? { shadows: blacks } : {}), ...(highlights ? { highlights } : {}), ...(fin ? { finish: fin } : {}) };
  }
  // The light department's exposure check: what the brightest parts keep (8.12: counted, never passed on).
  const exp = exposure?.status === 'use' ? pass(exposure.result, 'light', 'exposure') : null;
  if (exp) v.exposure = exp;
  // The director's light prose is the light department's to say (stage B): only contrast and colour stay.
  if (v.style?.parameters) for (const k of Object.keys(v.style.parameters)) if (!DIRECTOR_KEEPS.includes(k)) delete v.style.parameters[k];
  // The light plan by scheme (universal method, 8.12). The night interior is the proven low key (12.58–12.59); the
  // background is said by its light, not by its colours; the place's own lit sources may glow, with no place and no list
  // (a list rebuilds the picture sharp, 12.56); the colourist's sentence replaces "readable shadows".
  // Lit things behind the focus (night exterior: its lights dissolve only when there are lights behind; Codex x120).
  const F = map.debug?.F || 0;
  const states = new Map((map.debug?.items || []).map((x) => [x.id, { state: x.state, region: x.region || null, behind: Boolean(x.z?.[0] > F) }]));
  const glowOpts = { frameOf: (id) => states.get(id) || null, offNames: map.check.offNames || [] };
  const lk = lightPlan(v, analysis, { selection: director?.wordingSelection || null, ...glowOpts });
  if (lk) {
    v.lightPlan = lk;
    if (lk.replacesLayer) placeAsWash(v, map.check, analysis);
    // Only a dark plan says the blacks and how the background stands to the face; a picture's own-sources guard leaves the
    // colourist, the exposure and the director's background words to the scene (Denis 11.12, Codex x217).
    if (lk.background) {
      if (v.colour) { delete v.colour.shadows; delete v.colour.highlights; }
      delete v.exposure;
      // The plan says how the background stands to the face: a style value saying it otherwise goes (Codex x120).
      if (v.style?.parameters?.background) delete v.style.parameters.background;
    }
    if (lk.guard) {
      // Visible sources behind the focus are covered by the guard: no place, no position (proven rule 1, 8).
      const hidden = new Set((v.visibleEmitters || []).filter((e) => e.where === 'behind the focus').map((e) => e.name));
      v.visibleEmitters = (v.visibleEmitters || []).filter((e) => e.where !== 'behind the focus');
      // A light result may not place a hidden source either (Codex x118): its "from" goes.
      v.lightingResults = (v.lightingResults || []).map((l) => (l.from && hidden.has(l.from) ? (({ from, ...rest }) => rest)(l) : l));
      map.check.emitterNames = v.visibleEmitters.map((e) => e.name);
    }
    // Night: the focus sentence and the layers lose "round bokeh" — it asks for points of light behind her (bridge
    // test 10.12: no points without it).
    // Only with the library entry that was tested with it (Gate 1f E); never by code conditions (Codex x231).
    if (lk.rewriteBokeh) {
      const nob = (t) => String(t).replace(/soft shapes of their own colours with round bokeh/g, 'soft shapes of their own colours').replace(/soft shapes with round bokeh/g, 'soft tonal shapes');
      if (v.focus?.sentence) v.focus.sentence = nob(v.focus.sentence);
      if (map.check.focusSentence) map.check.focusSentence = nob(map.check.focusSentence);
      v.layers = (v.layers || []).map((l) => (l.looks ? { ...l, looks: nob(l.looks) } : l));
    }
    map.check.lightPlan = [lk.background, lk.guard, lk.grade].filter(Boolean);
  }
  // The face's shape, the light department's one sentence (Codex x230 P4): word for word, once; nothing removes it.
  if (modelling?.text) { v.modellingResult = modelling.text; map.check.lightPlan = [...(map.check.lightPlan || []), modelling.text]; map.check.modelling = { text: modelling.text, lit: modelling.litScreenSide }; }
  if (v.placeSignature) map.check.lightPlan = [...(map.check.lightPlan || []), v.placeSignature];
  // The director's placed sources, in every shot (night or not, Codex x208 #6): one linked sentence each (Denis 10.12),
  // said by it only — not again as a visible emitter; a hidden one is never named — the author's words say "the light
  // from beyond the frame" instead, and no written word may name it (checked in validateCrew).
  const pl = placedLight(v, analysis, { frameOf: (id) => states.get(id) || null, manifest: glowManifest(v, analysis, glowOpts) });
  if (pl) {
    v.linkedLight = { sentences: pl.sentences, ...(pl.hidden.length ? { neverNameTheFixture: true } : {}) };
    // A shown lamp in the upper part of the frame needs the headroom to be seen whole (Gate 1f E_v1/E_v2, Codex x224):
    // the automatic top edge moves above it; an author's or panel's shot size is never changed (the director chooses
    // hidden then, and the check below refuses the contradiction).
    if (!map.shotLocked && v.frame?.edges && pl.sentences.some((t) => /in the upper (?:left|centre|right) of the frame; it is seen whole/.test(t))) {
      v.frame.edges = v.frame.edges.replace(/Top edge of the frame [^.]*?,( bottom edge)/, 'Top edge of the frame well above the head, with room for the whole hanging light and clear space above it,$1').replace(/ ?The head is in the upper third of the frame\./, '').replace(/ ?The face fills the frame\./, '');
    }
    map.check.lightPlan = [...pl.sentences, ...(map.check.lightPlan || [])];
    // The director's placed sources are said by their linked sentences only (Denis 10.12): not again as a visible
    // emitter; a hidden one is never named — the author's light words say "the light from beyond the frame" instead,
    // and no written word may name a fixture (checked in validateCrew).
    const placedNames = new Set(analysis.scene.emitters.filter((m) => m.placementId).map((m) => analysis.scene.entities.find((e) => e.id === m.entityId)?.name).filter(Boolean));
    if (placedNames.size) {
      v.visibleEmitters = (v.visibleEmitters || []).filter((e) => !placedNames.has(e.name));
      map.check.emitterNames = (v.visibleEmitters || []).map((e) => e.name);
    }
    if (pl.hidden?.length) {
      // Source-specific (Codex x207 #3): a word another, shown source also goes by is never swapped or forbidden — the
      // hidden one is then not named by its own words only.
      const hiddenIds = new Set(pl.hidden.map((h) => h.entityId));
      const otherNames = analysis.scene.emitters.filter((m) => m.state === 'on' && m.entityId && !hiddenIds.has(m.entityId)).flatMap((m) => [String(m.kind || '').toLowerCase(), String(analysis.scene.entities.find((e) => e.id === m.entityId)?.name || '').toLowerCase().replace(/^(?:the|a|an) /, '')]).filter(Boolean);
      const shared = (w) => otherNames.some((n) => n === w || hasWord(n, w));
      // Its own name and kind, and any fixture word no shown source goes by ("the lamp" in a crew line by day).
      const phrases = [...new Set([...pl.hidden.flatMap((h) => [h.name, h.kind]), ...HIDDEN_FIXTURE_WORDS.filter((w) => !/s$/.test(w))].filter((x) => x && x.length > 2 && !shared(x)))].sort((a, b) => b.length - a.length);
      const re = phrases.length ? new RegExp(`\\b(?:the|a|an|this|that|its)?\\s*(?:${phrases.map(esc).join('|')})s?\\b`, 'gi') : null;
      // The author's verbatim words (dialogue, on-screen text) are never rewritten (Codex x210).
      const verbatimSet = new Set((map.check.allFacts || []).filter((f) => f.verbatim).map((f) => String(f.original || '')));
      const swap = (t) => (!re || verbatimSet.has(String(t)) ? String(t) : String(t).replace(re, (m0) => (/^[A-Z]/.test(m0) ? 'The single light from beyond the frame' : 'the single light from beyond the frame')));
      // Everywhere the writer reads words (Codex x206 #3), except the author's verbatim words (dialogue, on-screen text).
      for (const k of ['authorLight', 'sceneFacts', 'subject', 'action', 'authorFraming', 'keep', 'sound']) if (Array.isArray(v[k])) v[k] = v[k].map(swap);
      if (v.style?.facts) v.style.facts = v.style.facts.map(swap);
      v.lightingResults = (v.lightingResults || []).map((l) => ({ ...l, results: (l.results || []).map(swap) }));
      // ... and the crew's words (colour, exposure, air, surfaces, style values), which by day are not replaced by a plan.
      if (v.colour) for (const k of Object.keys(v.colour)) if (typeof v.colour[k] === 'string') v.colour[k] = swap(v.colour[k]);
      if (typeof v.exposure === 'string') v.exposure = swap(v.exposure);
      if (v.atmosphere) v.atmosphere = { ...v.atmosphere, ...(v.atmosphere.result ? { result: swap(v.atmosphere.result) } : {}), zones: (v.atmosphere.zones || []).map(swap) };
      v.surfaces = (v.surfaces || []).map(swap);
      for (const k of Object.keys(v.style?.parameters || {})) if (typeof v.style.parameters[k] === 'string') v.style.parameters[k] = swap(v.style.parameters[k]);
      if (map.check.lightResults) map.check.lightResults = map.check.lightResults.map(swap);
      if (map.check.keyResults) map.check.keyResults = map.check.keyResults.map((g) => g.map(swap));
      const bad = (t) => HIDDEN_FIXTURE_WORDS.some((w) => hasWord(String(t), w)) || phrases.some((ph) => hasWord(String(t), ph));
      for (const f of map.check.facts.concat(map.check.allFacts || [])) { f.terms = (f.terms || []).filter((t) => !bad(t)); f.own = (f.own || []).filter((t) => !bad(t)); }
      const protectedText = [...pl.sentences, lk?.guard || '', lk?.grade || ''].join(' ');
      map.check.hiddenWords = [...new Set([...HIDDEN_FIXTURE_WORDS, ...phrases])].filter((w) => !hasWord(protectedText, w) && !shared(w));
    }
  }

  v.intent = { notice: director.intent.notice || null };
  // Checks: fact terms without the crew word; atmosphere and palette present; negatives and claims.
  for (const f of map.check.facts.concat(map.check.allFacts || [])) {
    const words = director.crewTerms.flatMap((c) => [c.alias, ...c.forbidden]).map((w) => w.toLowerCase());
    f.terms = (f.terms || []).filter((t) => !words.some((w) => t.toLowerCase().includes(w) || w.includes(t.toLowerCase())));
    f.own = (f.own || []).filter((t) => !words.some((w) => t.toLowerCase().includes(w) || w.includes(t.toLowerCase())));
  }
  // A forbidden word the author used in its everyday meaning (not resolved as a crew word) may stay.
  const crewWords = new Set(director.crewTerms.flatMap((c) => [c.alias, ...c.forbidden]).map((w) => w.toLowerCase()));
  const authorAll = (map.check.allFacts || []).map((f) => `${f.original} ${f.normalized}`).join(' ');
  map.check.allowedWords = FORBIDDEN.filter((w) => !crewWords.has(w) && hasWord(authorAll, w));
  map.check.atmosphereMedium = merged.atmosphere?.medium && merged.atmosphere.medium !== 'none' ? merged.atmosphere.medium : null;
  map.check.palette = (merged.colour?.palette || []).slice(0, 4);
  map.check.negatives = analysis.facts.filter((f) => f.polarity === 'negative');
  map.check.sceneNames = analysis.scene.entities.map((e) => e.name.toLowerCase());
  map.crew = { archetypes: director.archetypes, school: director.lightingSchool, surfaces: merged.surfaces, atmosphere: merged.atmosphere, colour: merged.colour, dropped: merged.dropped };
  return map;
}

const NUM = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
const plural = (w, n) => (n === 1 ? w : /(?:s|sh|ch|x)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
// Light-source kinds the guard may name (Codex x118: a free-text kind could carry a position, equipment or a number).
const SOURCE_KIND = /^(?:[a-z-]+ ){0,2}(?:lamp|light|bulb|candle|sconce|lantern|chandelier|sign|window|screen|fireplace|fire|lightbox|pendant)$/;
const NOT_KIND = /\b(?:left|right|behind|above|below|camera|frame|key|fill|rim|back|soft ?box|reflector|bounce|spill|ambient|sky|sun|moon|daylight)\b|\d/;
const singular = (w) => (/(?:ss|us|is)$/.test(w) ? w : w.replace(/ies$/, 'y').replace(/(?:ches|shes|xes)$/, (m) => m.slice(0, -2)).replace(/s$/, ''));
// The light plan of a scene (universal method, 8.12): one decision for every shot — how the place behind stands to the
// face and how the colourist holds the blacks — by the scene's scheme. The author's light words are written anyway and
// win; a bright look the author asked for switches the plan off. The night interior is the proven low key (12.59: 6/6);
// the other schemes come from the corpus (12.55: practicals, deep blacks and fall-off went with cinematic frames; a day
// exterior with the sun behind and to the side, not a front sun) and are tested together (12.61).
// A night plan replaces the place's own layer with its background sentence: the place itself is that wash wherever its
// depth anchor landed (at, across or in front of the focus) and however its blur was asked (Gate 1b E, Codex x167/x168).
export function placeAsWash(v, check, analysis) {
  const id = analysis?.scene?.environment?.placeObjectId;
  const ent = id ? analysis.scene.entities.find((e) => e.id === id) : null;
  const name = ent?.name || ent?.names?.[0] || null;
  if (!name) return false;
  let changed = false;
  const out = []; const keep = [];
  for (const l of v.layers || []) {
    if (l.byColour || !(l.names || []).includes(name)) { out.push(l); continue; }
    changed = true;
    // A layer merged with other things keeps them (Codex x169: a required sign at the same depth is not lost); the place
    // goes to a wash layer of its own.
    const rest = l.names.filter((n) => n !== name);
    if (rest.length) { out.push({ ...l, names: rest }); keep.push(...rest); }
    out.push({ names: [name], where: 'behind the focus', looks: l.looks, byColour: true, part: name });
  }
  if (changed) v.layers = out;
  if (changed && check?.layerNames) check.layerNames = [...check.layerNames.filter((n) => n !== name), ...keep.filter((n) => !check.layerNames.includes(n))];
  return changed;
}
// The light's colour family from the source's own colour words.
export function toneOf(colour) {
  const c = String(colour || '').toLowerCase();
  if (!c) return null;
  if (/\b(?:warm|amber|orange|tungsten|incandescent|candle|golden|yellow|honey|sodium)\w*/.test(c)) return 'warm';
  if (/\b(?:cool|cold|blue|cyan|teal|icy|moon\w*|daylight|bluish)\b/.test(c)) return 'cool';
  const named = c.match(/\b(red|green|magenta|pink|purple|violet|white|neutral)\b/);
  return named ? named[1] : null;
}
// The linked light sentence of a source the director placed (Denis 10.12, Codex x204/x205): its place, look and light on
// the face in one sentence, so the drawn fixture and the light agree. Hidden: never named — only its light, from a
// place beyond the frame edge. Visible: what it is, where it hangs in the frame, how big it looks against the head, and
// its light on the face. The side is the screen side the light comes from (the cheek it reaches is on that side).
// How much of the frame the whole fixture spans as the camera sees it (Codex x230 P3: never against the head).
const SHARE_WORDS = { small: 'a small part of the frame', quarter: 'about a quarter of the frame', third: 'about a third of the frame' };
// Height by the eye line, never "above her head" — that read as hanging over her (Gate 1f E_v1/E_v2, Codex x224).
const HEIGHT_WORDS = (p) => ({ 'below-head': `below ${p} eye line`, 'head-level': `at ${p} eye line`, 'head-plus-near': `above ${p} eye line`, 'head-plus-mid': `well above ${p} eye line`, 'head-plus-far': `high above ${p} eye line` });
const VIS_PLACE = { 'upper-left': 'the upper left of the frame', 'upper-centre': 'the upper centre of the frame', 'upper-right': 'the upper right of the frame', left: 'the left of the frame', right: 'the right of the frame', edge: 'the frame, near its edge' };
const FIXTURE_WORDS = {
  'shielded-downward-emitter': { body: 'lamp with an opaque shade that opens downward', verb: 'hangs', part: 'open underside', adj: 'contained ' },
  'recessed-cutoff-emitter': { body: 'small ceiling spotlight', verb: 'is set', part: 'opening', adj: 'narrow ' },
  'compact-bare-emitter': { body: 'bare bulb', verb: 'hangs', part: null, adj: '' },
  'translucent-envelope-emitter': { body: 'lamp in a glowing translucent shade', verb: 'hangs', part: null, adj: 'soft ' },
  'wall-mounted-apertured-emitter': { body: 'wall light', verb: 'is mounted', part: 'opening', adj: 'contained ' },
};
// "shade" is not here: it is also shadow ("in the shade"); a lamp's shade is said with "lamp" (Codex x210).
export const HIDDEN_FIXTURE_WORDS = ['lamp', 'lamps', 'pendant', 'pendants', 'fixture', 'fixtures', 'lampshade', 'lampshades', 'bulb', 'bulbs', 'chandelier', 'chandeliers', 'sconce', 'sconces', 'lantern', 'lanterns', 'spotlight', 'spotlights', 'downlight', 'downlights'];
export function sideOf(sourceCoord, camera, subjectAt) {
  const r = frameDirection(sourceCoord, camera, { subject: subjectAt }).rel;
  if (r == null || Math.abs(r) < 22.5 || Math.abs(r) > 157.5) return null;
  return r > 0 ? 'right' : 'left';
}
function linkedSentence(m, k, { pos, objP, camera, subjectAt, person = true, subjectName = '', besides = null }) {
  const fam = ATLAS.families[m.placed.family || m.family] ? (m.placed.family || m.family) : 'unknown';
  const F = ATLAS.families[fam];
  const side = sideOf(m.sceneCoord, camera, subjectAt);
  const colour = String(m.colour || '').trim().toLowerCase();
  const cW = colour ? `${colour} ` : '';
  // A person's face, or the thing itself when the framed subject is not a person (Codex x209 #1: a bottle has no cheek).
  const thing = subjectName.replace(/^(?:the|a|an) /i, '') || 'subject';
  const cheek = person ? `${pos} ${side ? `screen-${side} ` : ''}brow and cheek` : `${side ? `the screen-${side} side of ` : ''}the ${thing}`;
  const it = person ? objP : `the ${thing}`;
  // Only the computed spill extent (Codex x231: no atmosphere such as "into the dark").
  const stop = ['none', 'weak'].includes(F.rearSpill) ? `, ending just behind ${it}` : F.rearSpill === 'present' ? `, falling off quickly around ${it}` : '';
  const pool = ['contained', 'narrow'].includes(F.spread);
  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  if (m.placed.mode === 'hidden') {
    const at = side ? ` at screen ${side}` : '';
    const from = {
      'below-head': side ? `just beyond the screen-${side} edge of the frame, below ${person ? 'head level' : `the ${thing}`}` : 'just below the bottom edge of the frame',
      'head-level': side ? `just beyond the screen-${side} edge of the frame, ${person ? 'at head level' : `level with the ${thing}`}` : `just beyond the edge of the frame, ${person ? 'at head level' : `level with the ${thing}`}`,
      'head-plus-near': `just above the top edge of the frame${at}`,
      'head-plus-mid': `above the top edge of the frame${at}`,
      'head-plus-far': `high above the top edge of the frame${at}`,
    }[m.placed.heightVsHead];
    const lead = pool ? `A ${cW}pool of light` : cap(`${cW}light`);
    return `${lead} falls from ${from} onto ${cheek}${stop}.`;
  }
  const w = FIXTURE_WORDS[fam] || { body: k, verb: 'hangs', part: null, adj: '' };
  const points = w.part ? `its ${w.part} points toward ${it}, and ` : '';
  const height = person ? HEIGHT_WORDS(pos)[m.placed.heightVsHead] : { 'below-head': 'lower than it', 'head-level': 'level with it', 'head-plus-near': 'a little higher than it', 'head-plus-mid': 'well above it', 'head-plus-far': 'high above it' }[m.placed.heightVsHead];
  // Seen whole with its top rim and clear space above it, its share of the frame (Gate 1g EV: lamps cut and huge).
  const whole = `; it is seen whole, its top rim included, with clear space above it, and spans ${SHARE_WORDS[m.placed.frameShare] || SHARE_WORDS.small}`;
  // The only glowing source in the frame, or which others may glow besides it — said here, so the fixture is named once.
  const excl = besides == null ? '' : besides ? `; besides it, only ${besides} may glow in the frame, and no other light source is visible in the frame` : '; no other light source is visible in the frame';
  // Between the camera and the subject, as the director placed it (Codex x224, x225 #2: what the check proves).
  const theName = subjectName ? subjectName.replace(/^(?:a|an) /i, 'the ') : 'the subject';
  const near = person ? `between the camera and ${theName}` : `between the camera and ${theName}`;
  return `The single ${w.body} ${w.verb} ${near}, ${height}, in ${VIS_PLACE[m.placed.region] || 'the frame'}${whole}; ${points}its ${w.adj}${cW}${pool ? 'pool of light' : 'light'} falls on ${cheek}${stop}${excl}.`;
}
// The linked sentences of every source the director placed (Denis 10.12), night or not (Codex x208 #6). The mode follows
// what the shot map finally shows (Codex x188/x189): kept out (the resolver, the author's "forbidden") → hidden; the
// author's "required" → visible with its resolved region, or none.
export function placedLight(v, analysis, { frameOf = null, manifest = null } = {}) {
  const target = analysis.scene.entities.find((e) => e.name === v.focus?.target) || analysis.scene.entities.find((e) => e.id === analysis.shot?.camera?.lookAtEntityId);
  const who = String(target?.name || '');
  const pos = /\b(?:woman|girl|lady|mother|daughter|actress|bride|grandmother|wife|sister)\b/i.test(who) ? 'her' : /\b(?:man|boy|guy|father|son|actor|groom|grandfather|husband|brother)\b/i.test(who) ? 'his' : "the subject's";
  const objP = pos === 'her' ? 'her' : pos === 'his' ? 'him' : 'the subject';
  const subjectAt = analysis.scene.entities.find((e) => e.id === analysis.shot?.camera?.lookAtEntityId)?.sceneCoord || null;
  const sentences = []; const hidden = [];
  for (const m0 of analysis.scene.emitters) {
    if (m0.state !== 'on' || !m0.placementId || !m0.placed || !m0.entityId) continue;
    const e = analysis.scene.entities.find((x) => x.id === m0.entityId);
    const k = singular(String(m0.kind || e?.name || '').toLowerCase().replace(/^(?:the|a|an) /, '').trim());
    const fin = frameOf ? frameOf(m0.entityId) : null;
    const mode = fin ? (fin.state === 'visible' ? 'visible' : 'hidden') : m0.placed.mode;
    const region = fin ? (mode === 'visible' ? fin.region || m0.placed.region || null : null) : m0.placed.region;
    const m = { ...m0, placed: { ...m0.placed, mode, region } };
    const besides = mode === 'visible' && manifest?.visPlaced === 1 ? manifest.list : null;
    sentences.push(linkedSentence(m, k, { pos, objP, camera: analysis.shot?.camera?.coord, subjectAt, person: target?.kind === 'person', subjectName: who, besides }));
    if (mode === 'hidden') hidden.push({ kind: k, name: String(e?.name || '').toLowerCase().replace(/^(?:the|a|an) /, ''), entityId: m0.entityId });
  }
  return sentences.length ? { sentences, hidden } : null;
}
// The wording library (Denis 11.12, Codex x231): tested sentences, used only when the director selects an entry for a
// scene that matches it; never selected by code from the time of day, the interior, a picture or keywords.
export const LIBRARY = JSON.parse(fs.readFileSync(path.join(HERE, 'crew', 'wording-library-v1.json'), 'utf8'));
// Does the director's decision and the scene match an entry's selector exactly? (a list of reasons when not)
export function libraryMismatch(entry, { intents = null, analysis }) {
  const why = [];
  const sel = entry?.selector || {};
  for (const k of ['overallLevel', 'faceOverBackground', 'backgroundReadability']) if (sel[k] && !sel[k].includes(intents?.[k])) why.push(`${k} is ${intents?.[k] ?? 'not given'}, the entry needs ${sel[k].join(' or ')}`);
  const pic = (analysis.scene.references || []).some((r) => r.role === 'place' || r.role === 'background-piece');
  if (typeof sel.placePicture === 'boolean' && sel.placePicture !== pic) why.push(sel.placePicture ? 'the entry needs a place picture' : 'the entry is for a shot without a place picture');
  if (sel.insideOutside && !sel.insideOutside.includes(analysis.scene.environment?.insideOutside)) why.push(`the entry is for ${sel.insideOutside.join(' or ')}`);
  return why;
}
// Flags that ride with a plan but are never fields the writer, the trace or the contract see.
const hiddenFlag = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: false });
// The code-owned light lines of a shot (Denis 11.12, Codex x231): a FACT — which sources glow in this shot's frame and
// where they are (each named once, the director's per-shot states) — and, only when the director selected a library
// entry, that entry's tested sentences. Nothing else: no atmosphere of our own by night, interior or picture.
export function glowManifest(v, analysis, { frameOf = null, offNames = [], offAnchors = [] } = {}) {
  const env = analysis.scene.environment;
  const placeRaw = String(env.placeType || '').trim().replace(/^(?:the|a|an) /i, '');
  const target = analysis.scene.entities.find((e) => e.name === v.focus?.target);
  const who = target?.name || 'the subject';
  const pos = /\b(?:woman|girl|lady|mother|daughter|actress|bride|grandmother|wife|sister)\b/i.test(who) ? 'her' : /\b(?:man|boy|guy|father|son|actor|groom|grandfather|husband|brother)\b/i.test(who) ? 'his' : "the subject's";
  const objP = pos === 'her' ? 'her' : pos === 'his' ? 'him' : 'the subject';
  // The sources on in THIS shot (the director's per-shot state is already on the emitters), by a controlled kind.
  const lit = [];
  for (const m of analysis.scene.emitters) {
    if (m.state !== 'on' || !m.entityId) continue;
    const e = analysis.scene.entities.find((x) => x.id === m.entityId);
    if (!e || e.kind === 'person') continue;
    const k = singular(String(m.kind || e.name).toLowerCase().replace(/^(?:the|a|an) /, '').trim());
    if (!SOURCE_KIND.test(k) || NOT_KIND.test(k)) continue;
    // Only a source the author named or a picture shows (never one Astra supposed).
    const OK = ['user-text', 'reference-observation', 'reference-role', 'task-lock'];
    if (!OK.includes(m.source) && !OK.includes(e.source) && !e.refTag) continue;
    lit.push({ m, k, e });
  }
  const placeTags = new Set((analysis.scene.references || []).filter((r) => r.role === 'place' || r.role === 'background-piece').map((r) => String(r.tag || '').toLowerCase()));
  const fromPicture = ({ e }) => Boolean(e && [e.refTag, ...(e.referenceTags || [])].some((t) => t && placeTags.has(String(t).toLowerCase())));
  // A source the director placed is said by its own linked sentence (hidden or shown, with its exclusivity) — never here.
  const shown = lit.filter(({ m }) => !m.placementId);
  // The guard: every source that may glow in the frame, with its place in this shot, once (Codex x230 P1). A source the
  // shot keeps out of the frame cannot glow in it.
  const inFrame = shown.filter(({ m }) => { const f = frameOf ? frameOf(m.entityId) : null; return !f || f.state !== 'offFrame'; });
  const groups = new Map();
  for (const x of inFrame) {
    const f = frameOf ? frameOf(x.m.entityId) : null;
    // Its place by its anchor — unless the anchor names a thing out of this frame (it would be drawn: never named).
    const anchor0 = String(x.m.anchor || '').trim().toLowerCase();
    const off = (offNames || []).map((n) => String(n).toLowerCase().replace(/^(?:the|a|an) /, '')).filter((n) => n.length > 1);
    const anchor1 = anchor0 && !off.some((n) => hasWord(anchor0, n)) && !(offAnchors || []).some((a) => String(a).toLowerCase() === anchor0 || anchor0.includes(String(a).toLowerCase())) ? anchor0 : '';
    // An anchor that only repeats the source ("a floor lamp behind her") says nothing more (dry run BR 11.12).
    const anchor = anchor1 && !hasWord(anchor1, x.k.split(' ').pop()) ? anchor1.replace(/^(?:a|an|the) /, '') : '';
    const key = `${x.k}|${anchor}|${f?.behind ? 'behind' : ''}`;
    const g = groups.get(key) || { k: x.k, anchor, behind: Boolean(f?.behind), ids: new Set(), items: [] };
    g.ids.add(x.m.entityId); g.items.push(x); groups.set(key, g);
  }
  const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);
  const own = inFrame.length > 0 && inFrame.every(fromPicture);
  const place = placeRaw ? (singular(placeRaw.toLowerCase()) === placeRaw.toLowerCase() ? placeRaw : placeRaw.replace(/s$/i, '')) : '';
  const items = [...groups.values()].map((g) => {
    const n = g.ids.size;
    const anchorBehind = /\bbehind\b/.test(g.anchor || '');
    const where = [g.anchor || null, g.behind ? (anchorBehind ? 'far behind the focus' : `behind ${objP}, far behind the focus`) : null].filter(Boolean).join(g.behind && anchorBehind ? ', ' : ' ');
    return `${n === 1 ? (groups.size === 1 ? `single ${g.k}` : g.k) : `${NUM[n] || n} ${plural(g.k, n)}`}${where ? `, ${where},` : ''}`;
  });
  const owner = own && place ? `the ${place}'s own ` : 'the ';
  // A director-placed shown fixture says the exclusivity in its own linked sentence (Codex x231 P1/P3: named once).
  const modeOf = (m) => { const f = frameOf ? frameOf(m.entityId) : null; return f ? (f.state === 'visible' ? 'visible' : 'hidden') : m.placed?.mode; };
  const visPlaced = new Set(lit.filter(({ m }) => m.placementId && m.placed && modeOf(m) === 'visible').map(({ m }) => m.entityId)).size;
  const list = items.length ? `${owner}${andList(items)}`.replace(/,,/g, ',') : '';
  return { lit, shown, inFrame, who, pos, place, owner, items, list, visPlaced };
}
export function lightPlan(v, analysis, { frameOf = null, selection = null, offNames = [], offAnchors = [] } = {}) {
  const { inFrame, who, pos, place, owner, items, visPlaced } = glowManifest(v, analysis, { frameOf, offNames, offAnchors });
  const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);
  const guard = items.length && visPlaced !== 1 ? `Only ${owner}${andList(items)} may glow in the frame; no other light source is visible in the frame.`.replace(/,,/g, ',') : null;
  const out = { scheme: 'sources', ...(guard ? { guard } : {}) };
  if (!selection) return guard ? out : null;
  // The director's library entry (its selector was checked against the director's decision when it answered).
  const entry = LIBRARY.entries.find((x) => x.id === selection.entryId);
  if (!entry) return guard ? out : null;
  // Only what glows in this frame lends its colour (a window out of frame is never said to keep its colour).
  const toneSet = inFrame;
  const kindsOf = (arr) => { const mp = new Map(); for (const { m, k } of arr) { const st = mp.get(k) || new Set(); st.add(m.entityId); mp.set(k, st); } return [...mp].map(([kk, ids]) => [kk, ids.size]); };
  const kinds = kindsOf(toneSet);
  const many = kinds.length > 1 || (kinds[0] && kinds[0][1] > 1);
  const named = andList(kinds.map(([kk, n]) => plural(kk, n)));
  const toneList = toneSet.map(({ m }) => toneOf(m.colour));
  const tones = toneList.some((t) => !t) ? [] : [...new Set(toneList)];
  const tone = tones.length === 1 ? tones[0] : null;
  const pair = tones.length === 2 ? `${tones[0]} and ${tones[1]}` : null;
  const colourW = pair ? `${pair} colours` : tone ? `${tone} colour` : many ? 'own colours' : 'own colour';
  const one = !many && toneSet.length === 1;
  const tail = toneSet.length ? `the ${one ? `single ${named}` : named} ${many ? 'keep their' : 'keeps its'} ${colourW} through a soft highlight roll-off` : entry.with.tailNone;
  const patch = pair ? `faint ${pair} patches` : `a faint ${tone ? `${tone} ` : ''}patch`;
  const fill = (t) => t.replace(/\$\{who\}/g, who).replace(/\$\{pos\}/g, pos).replace(/\$\{place\}/g, place).replace(/\$\{tail\}/g, tail).replace(/\$\{patch\}/g, patch);
  const plan = { scheme: entry.id, replacesLayer: Boolean(entry.with.replacesLayer), background: fill(entry.texts.background), ...(guard ? { guard } : {}), grade: fill(entry.texts.grade) };
  hiddenFlag(plan, 'rewriteBokeh', Boolean(entry.with.rewriteBokeh));
  hiddenFlag(plan, 'library', entry.id);
  return plan;
}

// The light department's modelling sentence (Codex x230 P4/P5): required for a seen face when the director wants a
// shaped face; its degree is the director's; its key lights the side it says, from in front of or beside her — never
// from behind her (that gives an edge only). Throws ShotMapError (the department answers again).
const MODEL_DEGREES = ['gentle', 'strong', 'severe'];
const FIXTURE_NOUN = new RegExp(`\\b(?:${HIDDEN_FIXTURE_WORDS.join('|')})\\b`, 'i');
export function checkModelling(raw, { plan, director, analysis }) {
  const want = director?.lightIntents?.modelling;
  const framed = analysis.scene.entities.find((e) => e.id === analysis.shot?.camera?.lookAtEntityId);
  // A face the camera sees (Codex x232): not a back or a face turned away.
  const facing = String((analysis.shot?.entities || []).find((x) => x.entityId === framed?.id)?.faceOrientation || '');
  const faceSeen = !/\b(?:back|away|behind|rear)\b/i.test(facing);
  const needed = Boolean(want && want !== 'flat' && director?.lightIntents?.faceOverBackground !== 'silhouette' && framed?.kind === 'person' && faceSeen);
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const text = typeof r?.text === 'string' ? r.text.trim().replace(/\s+/g, ' ') : '';
  if (!needed) return null;
  const E = (m) => new ShotMapError(`light plan: modellingResult ${m}`);
  if (!text) throw E(`is missing — the director wants ${want} modelling: give one sentence with the key's screen side, the lit side and the darker side of her face`);
  if (r.degree !== want) throw E(`degree is ${r.degree ?? 'not given'} — it is the director's: ${want}`);
  if (!['left', 'right'].includes(r.litScreenSide)) throw E('litScreenSide must be left or right');
  if (text.split(' ').length > 25) throw E('is longer than 25 words');
  if (/\b(?:her|his|their)\s+(?:left|right)\b/i.test(text)) throw E('names a side by the person\'s own left or right — use screen-left or screen-right');
  if (!new RegExp(`\\b(?:screen|frame)[- ]${r.litScreenSide}\\b`, 'i').test(text)) throw E(`does not say the lit screen side (screen-${r.litScreenSide})`);
  const opp = r.litScreenSide === 'left' ? 'right' : 'left';
  if (!new RegExp(`\\b(?:screen|frame)[- ]${opp}\\b`, 'i').test(text)) throw E(`does not say the darker screen side (screen-${opp})`);
  if (!/\b(?:darker|shadow|shade|falls? off|dim(?:mer)?)\b/i.test(text)) throw E('does not say that the other side stays darker');
  if (FIXTURE_NOUN.test(text)) throw E('names a lamp or fixture — say only the light');
  if (!/[.!]$/.test(text)) throw E('must be one full sentence');
  const key = (plan.contributions || []).find((c) => c.id === r.keyContributionId);
  if (!key) throw E(`keyContributionId ${r.keyContributionId ?? 'not given'} is not a contribution`);
  if (key.role !== 'key') throw E(`keyContributionId ${key.id} is not the key (role ${key.role || 'none'})`);
  if (!(key.targetResults || []).some((t) => t.entityId === framed.id && /face|cheek|brow/i.test(`${t.surfaceId || ''} ${t.effect || ''}`))) throw E(`key ${key.id} gives no result on her face`);
  if (key.kind === 'bounce' && !(key.pathSurfaceIds || []).length) throw E(`key ${key.id} is a bounce with no surface it bounces off`);
  // Where the key comes from (x232): its own source, or the source a created light repeats; else its scene direction.
  // Its own source for a direct key; for a created light the source it repeats, else its own scene direction — never an
  // invented direction where a real source has no place (Codex x233).
  const srcId = key.kind === 'direct' ? key.emitterId : key.kind === 'creative-unseen' ? key.motivationEmitterId || null : null;
  const em = srcId ? analysis.scene.emitters.find((m) => m.id === srcId) : null;
  const cam = analysis.shot?.camera?.coord;
  const subjectAt = framed?.sceneCoord || null;
  // An added light with its own direction comes from there, even when it repeats a source (the same rule as the resolver).
  const ownDir = key.kind === 'creative-unseen' && key.sceneDirection?.bearing ? { coord: key.sceneDirection, mode: 'position' } : null;
  const from = ownDir || (srcId ? (em?.sceneCoord?.bearing ? { coord: em.sceneCoord, mode: em.coordMode } : null) : null);
  if (['direct', 'creative-unseen'].includes(key.kind)) {
    const rel = from && cam?.bearing ? frameDirection(from.coord, cam, { subject: subjectAt, mode: from.mode }).rel : null;
    if (rel == null && em?.coordMode === 'incoming-direction' && !em?.sceneCoord?.bearing) throw E(`key ${key.id}: ${em.id} (${em.kind}) has no direction in this scene — key with an added light that repeats it (kind creative-unseen, motivationEmitterId ${em.id}) with its own sceneDirection, the side a crew would put it for this shot`);
    if (rel == null) throw E(`key ${key.id}: its light has no direction on her face (its source stands at her or has no place) — make the key a bounce off a lit surface in front of or beside her (kind bounce with pathSurfaceIds), or an added light with its own sceneDirection`);
    if (Math.abs(rel) < 67.5) throw E(`keys her face from ${em?.id || key.id}, which is behind her — from behind it lights only an edge; key from a source in front of or beside her`);
    const side = rel == null || Math.abs(rel) < 22.5 || Math.abs(rel) > 157.5 ? null : rel > 0 ? 'right' : 'left';
    if (side && side !== r.litScreenSide) throw E(`says screen-${r.litScreenSide}, but ${em?.id || key.id} lights her from screen-${side}`);
  }
  return { text, degree: r.degree, litScreenSide: r.litScreenSide, keyContributionId: r.keyContributionId };
}

// The place signature sentence (Codex x230 P2). Only parts of a place picture, seen behind the subject in this shot, never
// a person, a light source or a small thing; two or three, each once. Anything else: none (the rest of the place stays
// the picture's, said by its colours).
const SMALL_THING = /\b(?:cups?|mugs?|glass(?:es)?|plants?|flowers?|books?|bottles?|plates?|vases?|candles?|signs?|menus?|jars?|frames?|pictures?|posters?|ornaments?|boxes|box|bags?|chairs?|stools?)\b/i;
const tagKey = (t) => String(t || '').toLowerCase().replace(/^@/, '');
export function placeSignature(sig, analysis, map, v) {
  const anchors = sig?.anchors || [];
  if (!anchors.length) return null;
  const no = (why) => ({ why });
  if (anchors.length > 3) return no(`${anchors.length} parts (two or three)`);
  const skipped = [];
  const placeTags = new Set((analysis.scene.references || []).filter((r) => r.role === 'place' || r.role === 'background-piece').map((r) => tagKey(r.tag)));
  if (!placeTags.size) return no('no place picture');
  const items = new Map((map.debug?.items || []).map((x) => [x.id, x]));
  const F = map.debug?.F || 0;
  const emitterEnt = new Set(analysis.scene.emitters.map((m) => m.entityId).filter(Boolean));
  const seen = new Set(); const parts = []; const names = [];
  for (const a of anchors) {
    const e = analysis.scene.entities.find((x) => x.id === a.objectId);
    const it = items.get(a.objectId);
    if (!e || !a.screenRegion || seen.has(e.id) || e.kind === 'person' || emitterEnt.has(e.id)) { skipped.push(`${a.objectId}: not a usable part`); continue; }
    // Of the place picture itself, seen behind the focus in this shot; its side is the shot's, never the answer's (x232).
    const pic = [e.refTag, ...(e.referenceTags || [])].some((t) => t && placeTags.has(tagKey(t)));
    if (!pic) { skipped.push(`${e.name}: not from the place picture`); continue; }
    if (!it || it.state !== 'visible' || !(it.z?.[0] > F)) { skipped.push(`${e.name}: the shot does not show it behind her (${it ? `${it.state}, depth ${it.z?.[0]} vs focus ${F}` : 'not in the shot'})`); continue; }
    const rg = String(it.region || '');
    const side = /^(?:upper-|lower-)?left$/.test(rg) ? 'left' : /^(?:upper-|lower-)?right$/.test(rg) ? 'right' : /^(?:upper-|lower-)?centre$/.test(rg) ? 'centre' : null;
    if (!side || side !== a.screenRegion) { skipped.push(`${e.name}: at ${rg || 'no region'} in the shot, not ${a.screenRegion}`); continue; }
    const nm = String(e.name || '').toLowerCase().replace(/^(?:the|a|an) /, '').trim();
    if (!nm || SMALL_THING.test(nm) || new RegExp(`\\b(?:${HIDDEN_FIXTURE_WORDS.join('|')})\\b`, 'i').test(nm)) { skipped.push(`${e.name}: a small thing or a light`); continue; }
    seen.add(e.id); names.push(String(e.name).toLowerCase());
    parts.push(`the ${nm} ${a.screenRegion === 'left' ? 'at frame left' : a.screenRegion === 'right' ? 'at frame right' : 'in the middle of the frame'}`);
  }
  // The parts the shot really shows (Codex x232: never a side the shot does not give); the others are reported.
  if (!parts.length) return no(skipped.join('; '));
  const target = analysis.scene.entities.find((e) => e.name === v.focus?.target);
  const who = String(target?.name || '');
  const objP = /\b(?:woman|girl|lady|mother|daughter|actress|bride|grandmother|wife|sister)\b/i.test(who) ? 'her' : /\b(?:man|boy|guy|father|son|actor|groom|grandfather|husband|brother)\b/i.test(who) ? 'him' : 'the subject';
  const placeRaw = String(analysis.scene.environment.placeType || '').trim().replace(/^(?:the|a|an) /i, '');
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return { sentence: `Behind ${objP}, the ${placeRaw || 'place'} keeps its layout: ${list}.`, names, ...(skipped.length ? { why: skipped.join('; ') } : {}) };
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
  // Proven rules (proven-rules.md): the low-key sentences word for word; never "as in the picture" (it rebuilds the
  // place picture sharp, 12.56 C2).
  // Hard since step 2 (Codex x137): the protected 12.59 sentences are the tested low key; a paraphrase is rewritten once,
  // then refused.
  // Byte for byte (Codex x158): case, quotes and spacing count.
  for (const t of map.check.lightPlan || []) if (!text.includes(t)) { hard.push('a light-plan sentence is not written word for word'); break; }
  // ... and exactly once (Codex x206 #6).
  for (const t of map.check.lightPlan || []) if (text.split(t).length > 2) { hard.push('a light-plan sentence is written more than once'); break; }
  // The face's sides are the modelling sentence's (dry run 11.12): no other sentence may light its darker cheek.
  if (map.check.modelling?.lit) {
    const dark = map.check.modelling.lit === 'left' ? 'right' : 'left';
    const rest = prose.split(map.check.modelling.text).join(' ');
    const bad = rest.split(/(?<=[.;])\s+/).find((t) => new RegExp(`\\b(?:screen|frame)[- ]${dark}\\s+(?:cheek|cheekbone|brow|side of (?:her|his) face)\\b`, 'i').test(t) && /\b(?:lights?|lit|brightens?|glows?|catches|picks out|lifts?|shapes?|warms?)\b/i.test(t) && !/\b(?:dark|darker|shadow|shade|dim)\w*\b/i.test(t));
    if (bad) hard.push(`a sentence lights the darker cheek against the modelling sentence: "${bad.slice(0, 80)}"`);
  }
  // A hidden source is never named (Denis 10.12): no fixture word anywhere outside the author's dialogue.
  // The author's verbatim words are theirs (Codex x211 #1): only the rest of the prompt may not name the hidden fixture.
  const proseNoVerbatim = (map.check.allFacts || []).filter((f) => f.verbatim && f.original).reduce((t, f) => t.split(f.original).join(' '), prose);
  for (const w of map.check.hiddenWords || []) if (hasWord(proseNoVerbatim, w)) { hard.push(`a hidden light source is named ("${w}"): say only its light from beyond the frame`); break; }
  // With a linked light the cheek is named by its screen side only: "her left cheek" is the screen's right (Codex x202).
  // A lamp shown whole in the upper frame and a top edge just above the head cannot both be (Codex x224).
  if (!map.shotLocked && /in the upper (?:left|centre|right) of the frame; it is seen whole/.test(prompt) && /Top edge of the frame (?:just above the head|at the top of the hair|at the hairline)/.test(prompt)) hard.push('a lamp shown whole in the upper frame, but the top edge is just above the head: give the frame headroom or keep the lamp out of the frame');
  // In every shot (Denis 11.12, Gate 1f Anew_3: "light from frame right ... her right cheekbone" lit the wrong side): a
  // face part is named by its screen side only; the author's own words stay theirs.
  {
    const proseNoAuthor = (map.check.allFacts || []).filter((f) => f.original && f.original.length > 3).reduce((t, f) => t.split(f.original).join(' '), prose);
    const linked = (map.check.lightPlan || []).some((t) => /screen-(?:left|right) brow and cheek|onto (?:her|his|the subject's) brow and cheek/.test(t));
    if (/\b(?:her|his|their)\s+(?:left|right)\s+(?:cheek|cheekbone|brow|temple|jaw|eye)s?\b/i.test(proseNoAuthor) || (linked && /\b(?:her|his|their)\s+(?:left|right)\s+side\b/i.test(proseNoAuthor))) hard.push('a cheek or brow is named by the person\'s own left or right: use the screen side');
  }
  // Stage B step 7: no sentence of the prompt may lift the protected background (brighter, more visible, more readable).
  if (map.check.protectedBackground) {
    // Only the exact bytes of the protected sentences and the focus sentence are skipped (Codex x160: a clause glued to
    // a protected sentence is still read); dialogue {…} and on-screen text 【…】 are the author's words.
    let rest = text.replace(/\{[^}]*\}/g, ' ').replace(/【[^】]*】/g, ' ');
    // The author's own words are theirs (Codex x162: "She reveals the room" is the author's).
    for (const f of map.check.allFacts || []) for (const w of [f.original, f.authorText].filter((x) => typeof x === 'string' && x.length > 8)) rest = rest.split(w).join(' ¦ ');
    for (const m of [...(map.check.lightPlan || []), map.check.focusSentence].filter(Boolean)) rest = rest.split(m).join(' ¦ ');
    const sentences = rest.split(/(?<=[.!?])\s+|\n+|¦/).map((x) => x.trim().replace(/^[A-Z][A-Za-z ]{1,20}:\s*/, '')).filter((x) => /\p{L}{3}/u.test(x));
    const acc = accumulate(sentences.map((t) => ({ owner: 'E', field: 'prompt', text: t })), [{ id: 'claim:bg-below-face', backgroundNames: map.check.protectedBackground.names || [] }]);
    if (acc.verdict === 'reject') (map.check.protectedBackground.soft ? soft : hard).push(`a sentence lifts the protected background (${[...new Set(acc.pressures.flatMap((p) => p.hits.map((h) => h.kind)))].join(', ')}): "${acc.pressures[0].text.slice(0, 120)}"`);
  }
  const asPic = /\bas (?:in|on|seen in) the (?:[\p{L}]+ ){0,2}(?:picture|image|reference|photo)(?! (?:frame|booth|album))\b/iu;
  if (asPic.test(prose) && !asPic.test(author)) hard.push('"as in the picture" rebuilds the place picture');
  if (map.check.atmosphereMedium && !(MEDIUM_WORDS[map.check.atmosphereMedium] || [map.check.atmosphereMedium]).some(has)) soft.push(`the ${map.check.atmosphereMedium} is missing`);
  const pal = map.check.palette || [];
  if (pal.length >= 2 && pal.filter((c) => c.toLowerCase().split(/\s+/).some((w) => w.length > 2 && has(w))).length < 2) soft.push('the palette is missing');
  return { hard, soft };
}
// Which of the shot map's own problems are hard (spec §1.1): the author's facts and tags, out-of-frame names,
// equipment, numbers; the rest (length, counts) are soft.
export const isHardProblem = (p) => /writer gave no sentence map|lights the darker cheek|writer's map|lifts the protected background|^place tag|no light result is written|key light result is missing|light-plan sentence|hidden light source is named|a lamp shown whole in the upper frame|person's own left or right|as in the picture|equipment word|is not kept|author's words|out of frame|^tag @|millimetre|contrast ratio|the author said|not in the author's scene|focus sentence|^length \d+ words/.test(p);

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
