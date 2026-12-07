// Shot map (docs/research/cinema-atlas/shot-map.md, Phase 1; Codex x100/x101). One model of the shot that every prompt
// line is written from: what is in it, where each thing is in depth, what is in frame, where the focus is, how soft
// each layer is by thin-lens physics, and what each light source looks like and does. Auto-direct runs in two passes:
// Astra's analysis returns a candidate map (no prompt), this module resolves it, Astra writes the prompt from the
// resolved writer view only. Phase 1: Seedance, one static shot, focus fixed or deep, text/reference modes.
import { cleanLook, cameraOf, APERTURES, SHOT_HEIGHT_M, CROP, SHOT_WORDS, shotFraming } from './look.js';

export class ShotMapError extends Error {}

export const LAYERS = ['extreme-foreground', 'foreground', 'focus', 'near', 'middle', 'far', 'infinity'];
const FRONT = new Set(['extreme-foreground', 'foreground']);
export const VISIBILITY = ['required', 'allowed', 'forbidden', 'off-frame-required'];
export const SHARPNESS = ['critical', 'readable', 'may-be-soft', 'must-be-soft'];
export const SCALES = ['tabletop', 'small-room', 'medium-room', 'large-interior', 'long-interior', 'street', 'landscape'];
const KINDS = ['person', 'animal', 'product', 'prop', 'architecture', 'landscape', 'atmosphere', 'light-emitter'];
const SIZES = ['point', 'small', 'area', 'extended'];
const SOURCES = ['user-text', 'panel', 'reference-role', 'reference-observation', 'astra-inference'];
export const SHOTS = Object.keys(SHOT_HEIGHT_M);

// Private distance priors (metres; never written into a prompt). Front layers: from the camera. Layers behind the
// focus: how far behind it. Codex x100 §3.2; the café (medium-room) matches the measured 12.31–12.33 scenes.
const BEHIND = {
  tabletop: { near: [0.05, 0.2], middle: [0.2, 0.6], far: [0.6, 2] },
  'small-room': { near: [0.2, 0.6], middle: [0.6, 1.5], far: [1.5, 4] },
  'medium-room': { near: [0.3, 1], middle: [1, 3], far: [3, 8] },
  'large-interior': { near: [0.5, 2], middle: [2, 8], far: [8, 20] },
  'long-interior': { near: [1, 3], middle: [3, 12], far: [12, 40] },
  street: { near: [1, 3], middle: [3, 15], far: [15, 80] },
  landscape: { near: [2, 10], middle: [10, 100], far: [100, 1000] },
};
const INFINITY_M = 1e5;

// Physical levels (share of the frame width, the bins of look.js DOF_LEVELS) and, separately, what each family is asked
// for: Seedance under-blurs, so it is asked one step stronger from soft up (5.12–12.33). Kling etc. get their own rows.
const LEVEL_MIN = [['dissolved', 3.5], ['strong', 1.6], ['soft', 0.7], ['slight', 0.25], ['sharp', -1]];
export const levelOf = (pct) => LEVEL_MIN.find(([, min]) => pct >= min)[0];
export const CALIBRATION = {
  seedance: { sharp: 'sharp', slight: 'slight', soft: 'strong', strong: 'dissolved', dissolved: 'dissolved' },
};
// What a layer looks like at each requested level (no "subject", no "behind": the layer says where it is).
export const LAYER_WORDS = {
  sharp: 'sharp and clearly readable',
  slight: 'only slightly soft, clearly readable',
  soft: 'clearly soft: the larger shapes still read, small details do not',
  strong: 'soft blurry shapes of their own colours; details unreadable',
  dissolved: 'melted into smooth soft shapes of their own colours, nothing readable',
};
// A visible light source in that layer: small ones become discs, windows and sky soft bright areas (Codex x100 §1.6).
const EMITTER_WORDS = {
  small: { sharp: 'crisp, its own shape clear', slight: 'a little soft, its shape clear', soft: 'a soft glowing disc', strong: 'a large soft glowing disc', dissolved: 'a large soft glowing disc' },
  area: { sharp: 'a crisp bright shape', slight: 'a slightly soft bright shape', soft: 'a soft bright patch', strong: 'a soft glowing area without edges', dissolved: 'a soft glowing area without edges' },
};

// ── Thin lens (any distance, in front of or behind the focus) ────────────────────────────────────────────────────
// c(z) = f²/N · |z − F| / (z · (F − f)); share of the frame width = c / sensor width. f, F, z in mm.
export function defocusShare({ f, n, F, z, crop = 1 }) {
  const fa = f / crop;
  const width = 36 / crop;
  if (!(n > 0) || !(F > fa) || !(z > 0)) return 0;
  const c = ((fa * fa) / n) * Math.abs(z - F) / (z * (F - fa));
  return (100 * c) / width;
}
// Camera distance for a frame `fieldH` metres tall on the frame's short side (person: by shot size; object: its own).
export function focusDistanceMm({ f, crop = 1, fieldH }) {
  const fa = f / crop;
  const m = (24 / crop) / (fieldH * 1000);
  return (fa * (1 + m)) / m;
}
// Hyperfocal distance (mm) with one circle of confusion per format: 1/1500 of the frame width (0.024 mm full frame).
export const hyperfocalMm = ({ f, n, crop = 1 }) => { const fa = f / crop; return (fa * fa) / (n * (36 / crop / 1500)) + fa; };

// ── Candidate (pass 1) normalisation ──────────────────────────────────────────────────────────────────────────────
const str = (v, max = 160) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const fact = (v, allowed = null) => {
  const raw = v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v : { value: v };
  const value = typeof raw.value === 'string' ? raw.value.trim() : raw.value ?? null;
  if (value == null || value === '') return null;
  if (allowed && !allowed.includes(value)) return null;
  return { value, source: SOURCES.includes(raw.source) ? raw.source : 'astra-inference', explicit: raw.explicit === true, ...(raw.sourceId ? { sourceId: str(raw.sourceId, 60) } : {}) };
};
const list = (v, max = 12, len = 300) => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : []);
const range = (v) => (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isFinite(Number(x)) && Number(x) >= 0) ? [Math.min(+v[0], +v[1]), Math.max(+v[0], +v[1])] : null);

export function normalizeCandidate(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ShotMapError('the map is not an object');
  const ids = new Set();
  const entities = (Array.isArray(c.entities) ? c.entities : []).slice(0, 40).map((e, i) => {
    const id = str(e?.id, 40) || `e${i + 1}`;
    if (ids.has(id)) throw new ShotMapError(`duplicate id ${id}`);
    ids.add(id);
    const layer = LAYERS.includes(e?.layer) ? e.layer : null;
    if (!layer) throw new ShotMapError(`${id}: no layer`);
    return {
      id, name: str(e?.name, 80) || id, kind: KINDS.includes(e?.kind) ? e.kind : 'prop',
      source: SOURCES.includes(e?.source) ? e.source : 'astra-inference',
      required: e?.required === true, sharpness: SHARPNESS.includes(e?.sharpness) ? e.sharpness : null,
      visibility: VISIBILITY.includes(e?.visibility) ? e.visibility : 'allowed', layer,
      depthRangeM: range(e?.depthRangeM), screenRegion: str(e?.screenRegion, 40) || null,
      size: SIZES.includes(e?.size) ? e.size : null, functions: list(e?.functions, 4, 30),
      // Where it is in the place ("on the bedside table", "over the counter"): scene level, kept in the map only —
      // never written into the prompt unless the thing is visible (Codex x100 §4.3).
      anchor: str(e?.anchor, 80) || null,
    };
  });
  if (!entities.length) throw new ShotMapError('no entities');
  const byId = new Map(entities.map((e) => [e.id, e]));
  const f = c.focus && typeof c.focus === 'object' ? c.focus : {};
  const mode = ['fixed', 'deep', 'rack', 'track'].includes(f.mode) ? f.mode : 'fixed';
  const targetIds = list(f.targetIds, 3, 40).filter((id) => byId.has(id));
  const focus = { mode, source: SOURCES.includes(f.source) ? f.source : 'astra-inference', targetIds,
    nearRequiredId: byId.has(f.nearRequiredId) ? f.nearRequiredId : null, farRequiredId: byId.has(f.farRequiredId) ? f.farRequiredId : null };
  if (mode === 'fixed' && !targetIds.length) throw new ShotMapError('fixed focus without a target');
  const lights = (Array.isArray(c.lights) ? c.lights : []).slice(0, 8).map((l, i) => {
    const il = l?.illumination && typeof l.illumination === 'object' ? l.illumination : {};
    const emitterEntityId = byId.has(l?.emitterEntityId) ? l.emitterEntityId : null;
    return {
      id: str(l?.id, 40) || `light${i + 1}`, type: str(l?.type, 30) || 'unknown', emitterEntityId, anchor: str(l?.anchor, 80) || null,
      source: SOURCES.includes(l?.source) ? l.source : 'astra-inference', on: l?.on !== false,
      illumination: { targetIds: list(il.targetIds, 6, 40).filter((id) => byId.has(id)), directionInFrame: str(il.directionInFrame, 80) || null,
        hardness: ['hard', 'soft', 'mixed'].includes(il.hardness) ? il.hardness : null, colour: str(il.colour, 40) || null,
        visibleEffects: list(il.visibleEffects, 6), shadowEffects: list(il.shadowEffects, 4), reflectionEffects: list(il.reflectionEffects, 3) },
    };
  });
  const env = c.environment && typeof c.environment === 'object' ? c.environment : {};
  const fr = c.frame && typeof c.frame === 'object' ? c.frame : {};
  const mk = c.mustKeep && typeof c.mustKeep === 'object' ? c.mustKeep : {};
  return {
    mustKeep: Object.fromEntries(['subject', 'action', 'scene', 'style', 'sound', 'dialogue', 'keep'].map((k) => [k, list(mk[k], 10, 600)])),
    environment: { interiorExterior: fact(env.interiorExterior, ['interior', 'exterior', 'mixed']), placeType: fact(env.placeType),
      scale: fact(env.scale, SCALES), timeOfDay: fact(env.timeOfDay), weather: fact(env.weather) },
    frame: { shotSize: fact(fr.shotSize, SHOTS), height: fact(fr.height), angle: fact(fr.angle), placement: fact(fr.placement), fieldHeightM: Number(fr.fieldHeightM) > 0 ? Math.min(50, Number(fr.fieldHeightM)) : null },
    references: (Array.isArray(c.references) ? c.references : []).slice(0, 16).map((r) => ({ tag: str(r?.tag, 40), role: str(r?.role, 30), contributes: list(r?.contributes, 8, 40), excludes: list(r?.excludes, 8, 40) })).filter((r) => /^@[a-z][a-z0-9_]*$/i.test(r.tag)),
    entities, focus, lights,
    lightScheme: str(c.lightScheme, 20) || null,
    ambiguities: list(c.ambiguities, 6, 200),
  };
}

// ── Resolver ──────────────────────────────────────────────────────────────────────────────────────────────────────
const THIN = /\b(?:shallow|thin) focus|\bbokeh\b|\bblurr?(?:ed|y)?\b|\bout of focus\b|\bdepth of field\b|\bsoft background\b/i;
const DEEP = /\b(?:deep focus|everything (?:is |stays |in )?(?:in focus|sharp)|all (?:in focus|sharp)|nothing (?:is )?blurred|no blur)\b/i;
const mid = ([a, b]) => (a > 0 && b > 0 ? Math.sqrt(a * b) : (a + b) / 2);

// The author's own shot size, focal length and aperture, read from the typed text anywhere: the author's words win over
// the camera panel (Denis 7.12: "medium shot, 50mm, f/1.4" in the text must work as if set in the panel).
const userShot = (text) => SHOT_WORDS.find(([, re]) => re.test(String(text || '')))?.[0] || null;
export function userOptics(text) {
  const t = String(text || '');
  const mm = /(?:^|[^\p{L}\p{N}.])(\d{2,3})\s?(?:mm|мм)\b/iu.exec(t);
  const fn = /(?:^|[^\p{L}\p{N}])[fƒ]\s?\/\s?(\d{1,2}(?:[.,]\d)?)\b/iu.exec(t);
  const focal = mm && Number(mm[1]) >= 8 && Number(mm[1]) <= 800 ? Number(mm[1]) : null;
  const nVal = fn ? Number(fn[1].replace(',', '.')) : null;
  const ap = nVal ? APERTURES.reduce((a, b) => (Math.abs(b.n - nVal) < Math.abs(a.n - nVal) ? b : a)) : null;
  return { focal, aperture: ap };
}
// Auto focal length by shot size (Denis 7.12; Codex x100 §3.1 ranges): the usual lens for that frame, not always 35 mm.
export const AUTO_FOCAL = { full: 35, knees: 35, waist: 50, 'head-shoulders': 85, face: 85 };

export function resolveShotMap(candidate, { look: rawLook = null, userText = '', family = 'seedance' } = {}) {
  const map = normalizeCandidate(candidate);
  const look = cleanLook(rawLook) || {};
  const conflicts = [];
  const warnings = [];
  const cal = CALIBRATION[family] || CALIBRATION.seedance;
  const byId = new Map(map.entities.map((e) => [e.id, e]));

  // 1. Frame: the author's words win over the panel (Codex x101 §2), the panel over Astra's guess.
  const typedShot = userShot(userText);
  const panelShot = look.on !== false ? look.shot || null : null;
  let shot = typedShot || panelShot || map.frame.shotSize?.value || null;
  if (typedShot && panelShot && typedShot !== panelShot) conflicts.push({ id: 'shot-size', note: `The prompt says ${typedShot}, the camera panel ${panelShot}: the prompt's is used.` });
  const crop = CROP[cameraOf(look.camera)?.id] || 1;
  const typed = userOptics(userText);
  const panelFocal = look.on !== false && Number(look.focal) > 0 ? Number(look.focal) : null;
  const panelAp = look.on !== false ? APERTURES.find((a) => a.f === look.aperture) || null : null;
  if (typed.focal && panelFocal && typed.focal !== panelFocal) conflicts.push({ id: 'focal', note: `The prompt says ${typed.focal} mm, the camera panel ${panelFocal} mm: the prompt's is used.` });
  if (typed.aperture && panelAp && typed.aperture.f !== panelAp.f) conflicts.push({ id: 'aperture', note: `The prompt says ${typed.aperture.f}, the camera panel ${panelAp.f}: the prompt's is used.` });
  const ap = typed.aperture || panelAp;
  let n = ap?.n || null;

  // 2. Focus target and its distance.
  let mode = map.focus.mode === 'rack' || map.focus.mode === 'track' ? 'fixed' : map.focus.mode;
  if (map.focus.mode === 'rack' || map.focus.mode === 'track') warnings.push({ id: 'focus-mode', note: `${map.focus.mode} focus is not supported yet: focus stays on the first target.` });
  const targets = map.focus.targetIds.map((id) => byId.get(id)).filter(Boolean);
  const target = targets[0] || map.entities.find((e) => e.layer === 'focus') || map.entities[0];
  const person = target.kind === 'person' || target.kind === 'animal';
  if (!shot && person) shot = 'waist';
  const autoFocal = !typed.focal && !panelFocal;
  const f = typed.focal || panelFocal || (person ? AUTO_FOCAL[shot] : 50);
  const fieldH = person ? SHOT_HEIGHT_M[shot || 'waist'] : (map.frame.fieldHeightM || 0.4);
  const F = focusDistanceMm({ f, crop, fieldH });

  // Deep focus: the author's request wins over a wide panel aperture (a conflict, said); Astra's own guess never
  // overrides an author asking for blur; a stopped-down lens that physically holds every required layer reads as deep.
  const userDeep = DEEP.test(userText) || (map.focus.mode === 'deep' && map.focus.source === 'user-text');
  const userThin = THIN.test(userText);
  if (userDeep) {
    mode = 'deep';
    if (n && n <= 2.8) conflicts.push({ id: 'deep-vs-aperture', note: `The prompt asks for everything sharp, the camera panel has ${ap.f}: the prompt's deep focus is used.` });
  } else if (mode === 'deep' && userThin) mode = 'fixed';
  else if (mode === 'deep' && n && n <= 2.8) { mode = 'fixed'; warnings.push({ id: 'deep-guess', note: 'Astra suggested deep focus; the chosen aperture keeps the focus thin.' }); }

  // 3. Where each thing is (mm from the camera), and what is in frame.
  const scale = map.environment.scale?.value || (map.environment.interiorExterior?.value === 'exterior' ? 'street' : 'medium-room');
  const priors = BEHIND[scale];
  const place = (e) => {
    if (e.layer === 'focus') return e.depthRangeM ? [F + e.depthRangeM[0] * 1000, F + e.depthRangeM[1] * 1000] : [F, F];
    if (e.layer === 'infinity') return [INFINITY_M * 1000, INFINITY_M * 1000];
    if (FRONT.has(e.layer)) {
      const r = e.depthRangeM || (e.layer === 'extreme-foreground' ? [0.1, 0.4] : [0.4, Math.max(0.5, (F / 1000) * 0.7)]);
      return [Math.max(50, r[0] * 1000), Math.min(F - 50, Math.max(r[1] * 1000, r[0] * 1000 + 1))];
    }
    const r = e.depthRangeM || priors[e.layer];
    return [F + r[0] * 1000, F + r[1] * 1000];
  };
  const visibleOf = (e, emitter) => {
    if (e.visibility === 'required') return 'visible';
    if (e.visibility === 'forbidden') return 'omitted';
    if (e.visibility === 'off-frame-required') return 'off-frame';
    // "allowed": things of the place stay in their layer; a light source shows only where the map puts it in frame
    // (never "visible where possible": it widened the café shot, 12.31–12.33).
    if (emitter) return e.screenRegion && !/off|outside|beyond/i.test(e.screenRegion) ? 'visible' : 'off-frame';
    return 'visible';
  };
  const emitters = new Set(map.lights.map((l) => l.emitterEntityId).filter(Boolean));
  const physical = (pct) => (mode === 'deep' ? 'sharp' : n ? levelOf(pct) : null);
  const resolved = map.entities.map((e) => {
    const [z0, z1] = place(e);
    const crosses = z0 <= F && z1 >= F && z0 !== z1;
    const pct = n ? defocusShare({ f, n, F, z: mid([z0, z1]), crop }) : null;
    const near = n ? defocusShare({ f, n, F, z: z0, crop }) : null;
    const far = n ? defocusShare({ f, n, F, z: z1, crop }) : null;
    const level = e.layer === 'focus' || e === target ? 'sharp' : physical(pct);
    return { ...e, z: [Math.round(z0), Math.round(z1)], pct: pct == null ? null : Math.round(pct * 100) / 100, edges: near == null ? null : [Math.round(near * 100) / 100, Math.round(far * 100) / 100],
      mixed: crosses && e.layer !== 'focus', level, request: level ? cal[level] : null, shown: visibleOf(e, emitters.has(e.id) || e.kind === 'light-emitter') };
  });

  // Something the author or Astra wants readable but the optics blur: said, not silently changed.
  for (const e of resolved) {
    if ((e.sharpness === 'critical' || e.sharpness === 'readable') && e.shown === 'visible' && ['soft', 'strong', 'dissolved'].includes(e.level) && e.id !== target.id) {
      if (e.source === 'user-text') conflicts.push({ id: `readable-${e.id}`, note: `${e.name} should stay readable, but at this focus it is ${e.level}.` });
    }
  }
  const allSharp = resolved.filter((e) => e.shown === 'visible').every((e) => e.level === 'sharp' || e.level === 'slight');
  if (mode === 'fixed' && n && allSharp && resolved.length > 1) mode = 'deep-physics';

  // 4. Writer view: words only, no numbers.
  const visible = resolved.filter((e) => e.shown === 'visible');
  const order = (e) => mid(e.z);
  const layers = [];
  for (const e of visible.slice().sort((a, b) => order(a) - order(b))) {
    if (e.id === target.id || emitters.has(e.id) || e.kind === 'light-emitter') continue;
    const where = FRONT.has(e.layer) ? 'in front of the focus, between it and the camera' : e.layer === 'focus' ? 'at the focus' : 'behind the focus';
    const words = e.request ? LAYER_WORDS[e.request] : null;
    const last = layers[layers.length - 1];
    if (last && last.where === where && last.looks === words) last.things.push(e.name);
    else layers.push({ where, things: [e.name], looks: words, ...(e.mixed ? { note: 'crosses the focus: the part at the focus is sharp, nearer and farther parts soften' } : {}) });
  }
  const visibleEmitters = [];
  const illumination = [];
  for (const l of map.lights) {
    const e = l.emitterEntityId ? resolved.find((x) => x.id === l.emitterEntityId) : null;
    const shown = e ? e.shown : 'off-frame';
    if (e && shown === 'visible') {
      const big = ['area', 'extended'].includes(e.size) || /window|sky|screen|sign/i.test(`${l.type} ${e.name}`);
      visibleEmitters.push({ name: e.name, where: e.screenRegion, layer: FRONT.has(e.layer) ? 'in front of the focus' : e.layer === 'focus' ? 'at the focus' : 'behind the focus',
        looks: (big ? EMITTER_WORDS.area : EMITTER_WORDS.small)[e.request || 'sharp'] });
    }
    if (!l.on) continue;
    illumination.push({
      from: e && shown === 'visible' ? `the ${e.name} (in frame)` : `a ${l.type === 'unknown' ? 'light' : l.type} out of frame — name it only by its direction, never where it hangs in the room`,
      direction: l.illumination.directionInFrame, hardness: l.illumination.hardness, colour: l.illumination.colour,
      onto: l.illumination.targetIds.map((id) => byId.get(id)?.name).filter(Boolean),
      visibleEffects: l.illumination.visibleEffects, shadows: l.illumination.shadowEffects, reflections: l.illumination.reflectionEffects,
    });
  }
  const targetName = target.name;
  const behindSoft = resolved.filter((e) => e.shown === 'visible' && !FRONT.has(e.layer) && e.layer !== 'focus').map((e) => e.request).filter(Boolean);
  const strongest = ['dissolved', 'strong', 'soft', 'slight', 'sharp'].find((x) => behindSoft.includes(x)) || null;
  let focusSentence = null;
  if (mode === 'deep' || mode === 'deep-physics') {
    const near = resolved.find((e) => e.id === map.focus.nearRequiredId) || visible.slice().sort((a, b) => order(a) - order(b))[0];
    const far = resolved.find((e) => e.id === map.focus.farRequiredId) || visible.slice().sort((a, b) => order(b) - order(a))[0];
    const names = [...new Set([near?.name, targetName, far?.name].filter(Boolean))];
    focusSentence = `Deep focus: ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]} all stay sharp.`;
  } else if (n) {
    const lead = n <= 2 ? 'Aperture wide open, thin focus' : n <= 4 ? 'Shallow focus' : 'Natural depth of field';
    const allStrong = behindSoft.length && behindSoft.every((x) => x === 'strong' || x === 'dissolved');
    focusSentence = `${lead}: ${targetName} is sharp${allStrong ? '; background details unreadable' : ''}.`;
  }
  const tagOf = (r) => r.tag;
  const userTime = map.environment.timeOfDay?.source === 'user-text';
  const references = map.references.map((r) => {
    if (r.role !== 'place') return { tag: tagOf(r), role: r.role, contributes: r.contributes, excludes: r.excludes };
    const excludes = [...new Set([...r.excludes, 'its people', 'its camera angle', 'its depth of field', ...(userTime || map.lights.some((l) => l.source === 'user-text') ? ['its light and time of day'] : [])])];
    return { tag: tagOf(r), role: 'place', contributes: r.contributes.length ? r.contributes : ['layout', 'materials', 'colours'], excludes, inThisShot: mode.startsWith('deep') ? 'sharp' : strongest && strongest !== 'sharp' ? 'the out-of-focus background' : 'the background' };
  });
  const writerView = {
    mustKeep: map.mustKeep,
    place: { type: map.environment.placeType?.value || null, interiorExterior: map.environment.interiorExterior?.value || null, timeOfDay: map.environment.timeOfDay?.value || null, weather: map.environment.weather?.value || null },
    frame: { shot: shot || null, edges: shot && person ? shotFraming(shot, family) : null, height: map.frame.height?.value || null, angle: map.frame.angle?.value || null, placement: map.frame.placement?.value || null },
    focus: { target: targetName, mode: mode.startsWith('deep') ? 'deep' : 'fixed', sentence: focusSentence },
    layers, visibleEmitters, illumination, references,
    offFrame: resolved.filter((e) => e.shown !== 'visible' && !emitters.has(e.id)).map((e) => e.name),
  };
  // Scene level (Denis 7.12): the place and every light source with where it is and whether it is on — shared by all
  // shots of one location, so a lamp that leaves the frame in the next shot still lights it. Returned for the
  // storyboard; a later shot's pass 1 gets it as prior facts.
  const sceneMap = {
    environment: Object.fromEntries(Object.entries(map.environment).map(([k, v]) => [k, v?.value ?? null])),
    lights: map.lights.map((l) => ({ id: l.id, type: l.type, name: l.emitterEntityId ? byId.get(l.emitterEntityId)?.name : null, anchor: l.anchor || (l.emitterEntityId ? byId.get(l.emitterEntityId)?.anchor : null), on: l.on, colour: l.illumination.colour, hardness: l.illumination.hardness })),
    things: map.entities.filter((e) => e.kind !== 'person' && !emitters.has(e.id)).map((e) => ({ id: e.id, name: e.name, anchor: e.anchor })),
  };
  return {
    status: 'resolved', writerView, sceneMap, conflicts, warnings, lightScheme: map.lightScheme,
    debug: { f, autoFocal, n, crop, shot, F: Math.round(F), scale, mode, entities: resolved.map(({ id, name, layer, z, pct, edges, level, request, shown, mixed }) => ({ id, name, layer, z, pct, edges, level, request, shown, mixed })) },
  };
}

// Phase 1 gate (Codex x101 §4): Seedance video, Auto-direct, text or reference mode, plain-text prompt, one static shot.
export function shotMapApplies({ family, kind, direction, json, mode, text }) {
  if (family !== 'seedance' || kind !== 'video' || !direction || json) return false;
  if (mode && !['reference', 'text', 't2v', 'text-to-video'].includes(String(mode))) return false;
  // Rack focus, a camera move or several shots stay on the one-pass path until Phase 2.
  if (/\b(?:rack focus|pull(?:s|ing)? focus|focus (?:shifts?|moves?|pulls?|racks?)|dolly|tracking shot|orbit|pans?|tilts?|zoom(?:s|ing)?|crane|cut to|shot \d)\b/i.test(String(text || ''))) return false;
  return true;
}
