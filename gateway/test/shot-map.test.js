import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAnalysis, normalizePlan, resolveShot, validateWritten, defocusShare, focusDistanceMm, levelOf, userOptics, shotMapApplies, ShotMapError, AUTO_FOCAL, hyperfocalMm, frameDirection, REDUCED_PLAN } from '../src/shot-map.js';
import { placeAsWash } from '../src/crew.js';
import { createPromptAdapter } from '../src/prompt-adapter.js';
import { renderLook } from '../src/look.js';
import { loadMemos } from '../src/prompt-adapter.js';

const LOOK = { on: true, camera: 'modern', lens: 'clean', aperture: 'f/1.4' };
// The evening café: camera at the back of the room looking along the axis to the counter; window on the left wall.
const cafe = () => ({
  authorFacts: [
    { id: 'u1', block: 'subject', original: 'the woman from @image1 in a light linen shirt', normalized: 'The woman from @image1 wears a light linen shirt.', terms: ['woman', 'linen shirt'], tags: ['@image1'] },
    { id: 'u2', block: 'action', original: 'sips her coffee', normalized: 'She sips her coffee.', terms: ['sips', 'coffee'] },
    { id: 'u3', block: 'dialogue', original: 'Ещё кофе?', normalized: 'Ещё кофе?', verbatim: true },
  ],
  scene: {
    environment: { insideOutside: 'interior', placeType: 'café', scale: 'medium-room', timeOfDay: 'evening' },
    basis: { axis: { fromAnchorId: 'door', toAnchorId: 'counter', confidence: 0.8 } },
    entities: [
      { id: 'woman', kind: 'person', names: ['the woman'], sceneCoord: { bearing: 'centre', radius: 'contact', elevation: 'level' }, surfaceIds: ['face', 'hair'] },
      { id: 'table', kind: 'prop', names: ['the wooden table edge'], surfaceIds: ['tabletop'] },
      { id: 'shelves', kind: 'architecture', names: ['the wall shelves'] },
      { id: 'pendant', kind: 'light-fixture', names: ['the pendant lamp'], anchor: 'over the counter' },
      { id: 'window', kind: 'architecture', names: ['the arched window'], sceneCoord: { bearing: 'axis-left', radius: 'mid', elevation: 'level' } },
    ],
    emitters: [
      { id: 'lamp', entityId: 'pendant', kind: 'pendant lamp', sceneCoord: { bearing: 'axis-forward', radius: 'far', elevation: 'high' }, state: 'on', colour: 'warm', hardness: 'soft', size: 'small', anchor: 'over the counter' },
      { id: 'win', entityId: 'window', kind: 'window', sceneCoord: { bearing: 'axis-left', radius: 'mid', elevation: 'level' }, state: 'on', colour: 'cool', hardness: 'soft', size: 'area' },
    ],
    references: [{ tag: '@image1', role: 'character' }, { tag: '@image2', role: 'place', contributes: ['layout', 'materials'] }],
  },
  shot: {
    camera: { coord: { bearing: 'axis-back', radius: 'mid', elevation: 'level' }, lookAtEntityId: 'woman', shotSize: 'waist', height: 'eye level', angle: 'straight-on', behavior: 'locked-off' },
    entities: [
      { entityId: 'woman', presence: 'required', frameState: 'visible', screenRegion: 'centre', depthLayer: 'focus', readability: 'critical' },
      { entityId: 'table', presence: 'required', frameState: 'visible', screenRegion: 'lower-centre', depthLayer: 'foreground', depthRangeM: [0.6, 1.0] },
      { entityId: 'shelves', presence: 'allowed', frameState: 'unknown', screenRegion: 'centre', depthLayer: 'middle' },
      { entityId: 'pendant', presence: 'allowed', frameState: 'unknown', screenRegion: 'upper-right', depthLayer: 'far' },
      { entityId: 'window', presence: 'allowed', frameState: 'unknown', screenRegion: null, depthLayer: 'near' },
    ],
    focus: { mode: 'fixed', chosenTargetId: 'woman' },
  },
});
const planOf = (over = {}) => ({
  intent: 'warm evening intimacy', styles: ['drama'],
  styleParameters: { contrast: { value: 'medium to high', authority: 'style', sourceStyle: 'drama', operation: 'select' } },
  contributions: [
    { id: 'c1', kind: 'direct', role: 'back', emitterId: 'lamp', targetResults: [{ entityId: 'woman', surfaceId: 'hair', effect: 'a thin warm edge along her hair and shoulder' }], hardness: 'soft' },
    { id: 'c2', kind: 'creative-unseen', role: 'key', motivationEmitterId: 'win', createsEmitter: false, targetResults: [{ entityId: 'woman', surfaceId: 'face', effect: 'soft cool light on the near side of her face' }] },
    { id: 'c3', kind: 'bounce', role: 'fill', emitterId: 'lamp', pathSurfaceIds: ['tabletop'], targetResults: [{ entityId: 'woman', surfaceId: 'face', effect: 'warm light off the pale table lifts her chin' }] },
  ],
  atmosphere: { policy: 'none', reason: 'a quiet café' }, ...over,
});
const run = (a = cafe(), p = planOf(), opts = {}) => { const A = normalizeAnalysis(a); return resolveShot(A, normalizePlan(p, A), { look: LOOK, userText: 'Evening café, she sips coffee. @image1 @image2', ...opts }); };
const item = (r, id) => r.debug.items.find((x) => x.id === id);

test('physics: front and back of the focus, café numbers, deep street', () => {
  const F = focusDistanceMm({ f: 35, fieldH: 1 });
  assert.ok(Math.abs(defocusShare({ f: 35, n: 1.4, F, z: F + 3000 }) - 1.11) < 0.02);
  assert.equal(levelOf(defocusShare({ f: 35, n: 1.4, F, z: 300 })), 'dissolved');
  assert.ok(defocusShare({ f: 35, n: 1.4, F, z: 700 }) > defocusShare({ f: 35, n: 1.4, F, z: F + 700 }));
  assert.ok(hyperfocalMm({ f: 18, n: 8 }) < 2000);
});

test('the café: Auto focal by shot, every layer its own level, the lamp a disc that still lights her, no anchors or numbers', () => {
  const r = run();
  assert.equal(r.debug.f, AUTO_FOCAL.waist);
  assert.equal(item(r, 'table').level, 'dissolved');
  assert.equal(item(r, 'shelves').request, 'strong');
  assert.equal(item(r, 'window').state, 'offFrame', 'allowed without a place in the frame stays out');
  const wv = r.writerView;
  assert.equal(wv.layers[0].where, 'in front of the focus, between it and the camera');
  assert.deepEqual(wv.visibleEmitters.map((e) => e.looks), ['a large soft glowing disc']);
  assert.ok(wv.lightingResults.some((l) => l.from === 'the pendant lamp' && /behind the subject/.test(l.direction)));
  assert.ok(wv.lightingResults.some((l) => /frame left/.test(l.direction) && !l.from), 'the window out of frame lights from frame left, unnamed');
  assert.doesNotMatch(JSON.stringify(wv), /over the counter|arched window|\d+ ?mm|f\/\d/);
  assert.match(wv.references.find((x) => x.tag === '@image2').asBackground, /^it keeps its layout, materials and colours, but in this shot it is the out-of-focus background\. Do not take its camera viewpoint, composition, depth of field or edge sharpness; re-render it behind the focal plane\. Its light and time of day come from this shot\.$/, '12.44: a soft background seen as the picture is the out-of-focus background');
  assert.equal(r.sceneMap.emitters.find((m) => m.id === 'lamp').anchor, 'over the counter');
});

test('R180: the camera turned around — the window moves to frame right, out of frame; the lamp is behind the camera', () => {
  const a = cafe();
  a.shot.camera.coord = { bearing: 'axis-forward', radius: 'mid', elevation: 'level' };
  const r = run(a);
  assert.match(frameDirection({ bearing: 'axis-left', radius: 'mid', elevation: 'level' }, a.shot.camera.coord, { subject: { bearing: 'centre' } }).words, /frame right/);
  assert.equal(item(r, 'pendant').state, 'offFrame', 'outside the field of view by geometry');
  assert.ok(r.warnings.some((w) => w.id === 'rim-c1'), 'a rim from a front light is dropped');
});

test('light rules: creative-unseen needs a source and is off with available light; off sources neither glow nor light; bounce needs a surface', () => {
  let r = run(cafe(), planOf({ availableLightOnly: true }));
  assert.ok(r.warnings.some((w) => w.id === 'contribution-c2'));
  const a = cafe(); a.scene.emitters[0].state = 'off';
  r = run(a);
  assert.equal(r.writerView.visibleEmitters[0].looks, 'switched off, not glowing');
  assert.ok(!r.writerView.lightingResults.some((l) => l.from === 'the pendant lamp'));
  r = run(cafe(), planOf({ contributions: [{ id: 'b', kind: 'bounce', emitterId: 'lamp', pathSurfaceIds: ['nothing'], targetResults: [{ effect: 'x' }] }, { id: 'n', kind: 'direct', createsEmitter: true, emitterId: 'lamp', targetResults: [{ effect: 'y' }] }] }));
  assert.ok(r.warnings.some((w) => w.id === 'contribution-b') && r.warnings.some((w) => w.id === 'contribution-n'));
});

test('focus away from the framed subject; deep with endpoints; impossible deep is a conflict; exact typed aperture', () => {
  const a = cafe(); a.shot.focus.chosenTargetId = 'shelves';
  let r = run(a);
  assert.equal(r.debug.target, 'shelves');
  assert.notEqual(item(r, 'woman').level, 'sharp');
  r = run(cafe(), planOf(), { userText: 'Everything sharp, deep focus.' });
  assert.equal(r.writerView.focus.mode, 'deep');
  assert.ok(r.conflicts.some((c) => c.id === 'deep-vs-aperture'));
  assert.match(r.writerView.focus.sentence, /^Deep focus:/);
  r = run(cafe(), planOf(), { userText: 'Deep focus at f/1.4, everything sharp, 85mm.' });
  assert.ok(r.conflicts.some((c) => c.id === 'deep-impossible'));
  assert.deepEqual(userOptics('50mm at f/1.8'), { focal: 50, n: 1.8 });
  r = run(cafe(), planOf(), { userText: 'medium shot at f/1.8' });
  assert.equal(r.debug.n, 1.8);
});

test('author over panel: shot, focal, aperture with override notes; a forbidden target falls back with a warning', () => {
  const A = normalizeAnalysis(cafe());
  const r = resolveShot(A, normalizePlan(planOf(), A), { look: { ...LOOK, shot: 'full', focal: 24, aperture: 'f/8' }, userText: 'Medium shot, 85mm, f/1.4.' });
  assert.deepEqual([r.debug.shot, r.debug.f, r.debug.n], ['waist', 85, 1.4]);
  assert.deepEqual(r.conflicts.map((c) => c.id).sort(), ['aperture', 'focal', 'shot-size']);
  const a = cafe(); a.shot.focus.chosenTargetId = 'window';
  assert.ok(run(a).conflicts.some((c) => c.id === 'focus-target'));
});

test('a broken analysis is refused; a missing plan gives the reduced plan (author light only)', () => {
  assert.throws(() => normalizeAnalysis(null), ShotMapError);
  assert.throws(() => normalizeAnalysis({ scene: { entities: [] } }), ShotMapError);
  assert.throws(() => normalizeAnalysis({ scene: { entities: [{ id: 'a' }, { id: 'a' }] } }), ShotMapError);
  assert.throws(() => normalizeAnalysis({ scene: { entities: [{ id: 'a' }], emitters: [{ id: 'l', entityId: 'zz' }] } }), ShotMapError);
  const A = normalizeAnalysis(cafe());
  const r = resolveShot(A, null, { look: LOOK, userText: '' });
  assert.equal(r.writerView.lightingResults.length, 0);
  assert.equal(REDUCED_PLAN.availableLightOnly, true);
});

const goodFor = (r) => {
  const v = r.writerView;
  return ['Subject: The woman from @image1 wears a light linen shirt.', 'Action: She sips her coffee. {Ещё кофе?}', (v.references.find((x) => x.asBackground) ? `References: @image2 is the place: ${v.references.find((x) => x.asBackground).asBackground}` : 'References: @image2 is the place: it gives the layout and materials, not its people or camera angle.'),
    'Scene: an evening café.', `Framing: ${v.frame.edges} ${v.layers.map((l) => `${l.names.join(', ')}: ${l.looks}.`).join(' ')} ${v.visibleEmitters.map((e) => `${e.name}: ${e.looks}.`).join(' ')} ${v.focus.sentence}`,
    `Style: ${v.lightingResults.map((l) => `Light ${l.direction}: ${l.results.join('; ')}.`).join(' ')}`, 'Camera: Locked-off camera, eye-level, straight-on front view.'].join('\n');
};
test('validator: equipment, numbers, out-of-frame names and anchors, tags, author facts, the view content', () => {
  const r = run();
  assert.deepEqual(validateWritten(goodFor(r), r, { tags: ['image1', 'image2'] }), []);
  assert.ok(validateWritten('Subject: The woman from @image1 wears a light linen shirt. She sips her coffee. {Ещё кофе?} @image2', r, { tags: ['image1', 'image2'] }).some((e) => /focus sentence/.test(e)));
  const bad = 'Subject: The woman. A softbox and a reflector light her from the arched window over the counter at 85mm f/1.4.';
  const e = validateWritten(bad, r, { tags: ['image1'] });
  for (const want of [/softbox/, /reflector/, /millimetre/, /over the counter/, /arched window/, /@image1/, /not kept/, /place reference sentence/]) assert.ok(e.some((x) => want.test(x)), String(want));
});

test('gate: Seedance, direction, plain text, reference-to-video, static shot only', () => {
  const b = { family: 'seedance', kind: 'video', direction: 'cinematic-trial', json: false, mode: 'reference-to-video', text: 'She sips coffee.' };
  assert.equal(shotMapApplies(b), true);
  assert.equal(shotMapApplies({ ...b, direction: null }), false);
  assert.equal(shotMapApplies({ ...b, text: 'Slow push in on her.' }), false);
  assert.equal(shotMapApplies({ ...b, family: 'kling' }), false);
});

function fakeLlm(answers, cost = 0) {
  const calls = [];
  return { calls, async chat(user, body) { calls.push(body); const a = answers[Math.min(calls.length - 1, answers.length - 1)]; return { text: typeof a === 'function' ? a(body) : a, model: 'chatgpt:test', costUsd: typeof cost === 'function' ? cost(calls.length) : cost, ms: 10 }; } };
}
const BODY = { prompt: 'Evening café, she sips coffee. @image1 @image2', model: { family: 'dz-seedance-2.5', kind: 'video' }, direction: 'cinematic-trial', look: LOOK, context: { mode: 'reference-to-video', tags: [{ tag: 'image1', label: 'the woman' }, { tag: 'image2', label: 'the café' }] } };
const GOOD = JSON.stringify({ prompt: goodFor(run()), changes: ['map'] }); // eslint-disable-line no-unused-vars



test('render: a map-written prompt gets no engine focus on top; the old directed path still does', () => {
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const p = 'Subject: The woman from @image1.\nFraming: Waist-up shot. Top edge of the frame just above the head, bottom edge at the waist. Deep focus: the table, the woman and the shelves all stay sharp.';
  assert.doesNotMatch(renderLook(p, LOOK, { kind: 'video', memo, directed: 'map' }), /thin focus|everything behind/);
  assert.match(renderLook(p.replace(/ Deep focus:.*$/, ''), LOOK, { kind: 'video', memo, directed: true }), /Aperture wide open, thin focus/);
});

test('Denis 7.12: a critical foreground thing is a focus target too; an unmotivated accent is allowed by a cinematic style; the era never removes', () => {
  const a = cafe(); a.shot.entities.find((s) => s.entityId === 'table').readability = 'critical';
  let r = run(a, planOf(), { userText: 'f/8, the table in front and her both sharp.' });
  assert.ok(['sharp', 'slight'].includes(item(r, 'table').level));
  r = run(cafe(), planOf({ styles: ['cinematic'], contributions: [{ id: 'u', kind: 'creative-unseen', role: 'back', createsEmitter: false, sceneDirection: { bearing: 'axis-forward', elevation: 'high' }, targetResults: [{ entityId: 'woman', effect: 'a thin warm edge along her hair' }] }] }));
  assert.ok(r.writerView.lightingResults.some((l) => /edge/.test(l.results[0])));
  r = run(cafe(), planOf({ styles: ['documentary'], contributions: [{ id: 'u', kind: 'creative-unseen', createsEmitter: false, sceneDirection: { bearing: 'axis-forward' }, targetResults: [{ entityId: 'woman', effect: 'x' }] }] }));
  assert.ok(r.warnings.some((w) => w.id === 'contribution-u'));
  const e = cafe(); e.scene.entities.push({ id: 'phone', kind: 'prop', names: ['a smartphone'], era: 'today', source: 'user-text' }); e.shot.entities.push({ entityId: 'phone', presence: 'required', frameState: 'visible', screenRegion: 'centre', depthLayer: 'focus' });
  const A = normalizeAnalysis(e);
  r = resolveShot(A, normalizePlan(planOf(), A), { look: { ...LOOK, era: '1950s' }, userText: '' });
  assert.equal(item(r, 'phone').state, 'visible');
  assert.ok(!r.conflicts.some((c) => /era/.test(c.id)) && !r.warnings.some((w) => w.id === 'era-phone'));
});


test('12.40: a person at the lens keeps a body; a washed background is colours; a reverse takes only the look of the place picture', () => {
  // The café as is: the shelves are a wash; the place picture still gives everything (12.41).
  let r = run();
  const shelves = r.writerView.layers.find((l) => l.names.includes('the wall shelves'));
  assert.equal(shelves.byColour, true);
  assert.match(shelves.looks, /round bokeh/);
  assert.match(r.check.focusSentence, /everything behind the woman lies beyond the focal plane/);
  assert.equal(r.writerView.layers[0].looks, 'out of focus, a soft shape of its own colours', 'the table at the lens stays a thing');
  assert.ok(!r.check.layerNames.includes('the wall shelves'), 'a wash is not checked by the names of its things');
  const place = r.writerView.references.find((x) => x.tag === '@image2');
  assert.equal(place.contributes, undefined, 'no list of its things');
  assert.match(place.asBackground, /^it keeps its layout, materials and colours, but in this shot it is the out-of-focus background/);
  // A second place picture and a background piece: each its own background job (Denis 8.12).
  const multi = cafe();
  multi.scene.references.push({ tag: '@image3', role: 'place' }, { tag: '@image4', role: 'background-piece', placement: 'the wall behind her' });
  const refs = run(multi).writerView.references;
  assert.ok(refs.find((x) => x.tag === '@image3').asBackground);
  assert.equal(refs.find((x) => x.tag === '@image4').asBackground, 'it keeps its shape, materials and colours, but in this shot it is out of focus. Do not take its depth of field or edge sharpness; re-render it behind the focal plane. Its light and time of day come from this shot.');
  // Shelves the author asked for stay named, soft, never a wash.
  const req = cafe(); req.shot.entities.find((x) => x.entityId === 'shelves').presence = 'required';
  const sh2 = run(req).writerView.layers.find((l) => l.names.includes('the wall shelves'));
  assert.deepEqual([sh2.byColour, sh2.looks], [undefined, 'soft blurry shapes of their own colours; details unreadable']);
  // Named things behind (R180, 8.12): the focal plane and a steady blur, never "dissolves".
  const fs2 = run(req).check.focusSentence;
  assert.match(fs2, /everything behind the woman lies beyond the focal plane, its details unreadable; the background blur stays the same/);
  assert.ok(!/dissolves/.test(fs2));
  // What she stands or sits on is not a thing named behind her (PARK v46, 8.12).
  const sup = structuredClone(req); sup.shot.supportEntityId = 'shelves';
  assert.match(run(sup).check.focusSentence, /dissolves into large, unreadable soft shapes/);
  const con = structuredClone(req); const sh = con.scene.entities.find((e) => e.id === 'shelves'); sh.kind = 'surface'; sh.sceneCoord = { bearing: 'centre', radius: 'contact', elevation: 'low' };
  assert.match(run(con).check.focusSentence, /dissolves into large, unreadable soft shapes/);
  assert.equal(r.writerView.frame.turned, undefined);
  // A man at the lens: alive, his visible part and his share of the frame; never merged with the table.
  const a = cafe();
  a.scene.entities.push({ id: 'man', kind: 'person', names: ['the man'] });
  a.shot.entities.push({ entityId: 'man', presence: 'required', frameState: 'visible', screenRegion: 'left', depthLayer: 'foreground', depthRangeM: [0.5, 0.9], faceOrientation: 'back to camera', visiblePart: 'the back of his head and his shoulder', frameShare: 0.33 });
  r = run(a);
  const man = r.writerView.layers.find((l) => l.names.includes('the man'));
  assert.deepEqual([man.alive, man.share, man.visiblePart, man.facing, man.names.length], [true, 'about a third of the frame', 'the back of his head and his shoulder', 'back to camera', 1]);
  // The place picture was taken looking along the axis; the camera now looks back at her: turned.
  const b = cafe();
  b.scene.references[1] = { tag: '@image2', role: 'place', contributes: ['window-side seating', 'window colours', 'worn wood', 'cream plaster'], viewFrom: { bearing: 'axis-back', radius: 'mid', elevation: 'level' }, viewLookAt: 'axis-forward' };
  b.shot.camera.coord = { bearing: 'axis-forward', radius: 'mid', elevation: 'level' };
  r = run(b);
  assert.equal(r.writerView.frame.turned, true);
  const p2 = r.writerView.references.find((x) => x.tag === '@image2');
  assert.deepEqual(p2.contributes, ['worn wood', 'cream plaster', 'colours']);
  assert.ok(p2.excludes.includes('what its own camera sees'));
  assert.ok(p2.excludes.some((x) => /^its own depth of field and edge sharpness \(this shot's focus decides/.test(x)), 'a reverse never takes the picture\'s depth of field (8.12)');
  // A second place picture taken from this side: not a reverse for the shot; the turned picture is still reduced.
  const c = structuredClone(b);
  c.scene.references.push({ tag: '@image3', role: 'place', viewFrom: { bearing: 'axis-forward', radius: 'far', elevation: 'level' }, viewLookAt: 'axis-back' });
  assert.equal(run(c).writerView.frame.turned, undefined);
  // The author asks for the picture's layout: kept.
  const d = structuredClone(b);
  d.authorFacts.push({ id: 'u9', block: 'scene', original: 'keep the layout of @image2', normalized: 'Keep the layout of @image2.' });
  assert.ok(run(d).writerView.references.find((x) => x.tag === '@image2').contributes.includes('window-side seating'));
  // The same layout asked for in a normal shot: the background job keeps the view (Codex x114).
  const g = cafe(); g.authorFacts.push({ id: 'u9', block: 'scene', original: 'keep the layout of @image2', normalized: 'Keep the layout of @image2.' });
  assert.doesNotMatch(run(g).writerView.references.find((x) => x.tag === '@image2').asBackground, /camera viewpoint/);
  // Astra's shotView wins over the coordinates, both ways.
  const e = structuredClone(b);
  e.scene.references[1].shotView = 'same';
  assert.equal(run(e).writerView.frame.turned, undefined);
  delete e.scene.references[1].viewFrom; e.scene.references[1].shotView = 'reverse';
  assert.equal(run(e).writerView.frame.turned, true);
  // No camera place, or the same view: cannot tell or not turned.
  b.shot.camera.coord = { bearing: 'axis-back', radius: 'mid', elevation: 'level' };
  assert.equal(run(b).writerView.frame.turned, undefined);
  delete b.shot.camera.coord;
  assert.equal(run(b).writerView.frame.turned, undefined);
  // A man Astra saw but the author did not ask for: no "alive".
  a.shot.entities.find((x) => x.entityId === 'man').presence = 'allowed';
  assert.equal(run(a).writerView.layers.find((l) => l.names.includes('the man'))?.alive, undefined);
});

test('x119 (8.12): things of the place picture the author did not name are never listed; the place tag once; the sun side', () => {
  // The shelves and the lamp come from the place picture; Astra wants the shelves seen.
  const a = cafe();
  a.scene.entities.find((e) => e.id === 'shelves').refTag = '@image2';
  a.scene.entities.find((e) => e.id === 'pendant').refTag = '@image2';
  a.shot.entities.find((x) => x.entityId === 'shelves').presence = 'required';
  let r = run(a);
  const sh = r.writerView.layers.find((l) => l.names.includes('the wall shelves'));
  assert.equal(sh.byColour, true, 'a picture thing behind the focus is said by its colours');
  assert.ok(!r.check.layerNames.includes('the wall shelves'));
  assert.ok(!r.writerView.visibleEmitters.some((e) => e.name === 'the pendant lamp'), 'a picture lamp behind the focus is not placed');
  assert.ok(!r.writerView.lightingResults.some((l) => l.from === 'the pendant lamp'));
  assert.match(r.check.focusSentence, /dissolves/);
  // The author names the shelves: they stay named.
  const b = structuredClone(a);
  b.authorFacts.push({ id: 'u9', block: 'scene', original: 'the shelves behind her', normalized: 'The shelves are behind her.' });
  r = run(b);
  assert.equal(r.writerView.layers.find((l) => l.names.includes('the wall shelves')).byColour, undefined);
  // The place tag twice: an error; once: none.
  r = run(a);
  const once = goodFor(r);
  assert.ok(!validateWritten(once, r, { tags: ['image1', 'image2'] }).some((e) => /place tag/.test(e)));
  const twice = once.replace('Scene: an evening café.', 'Scene: the evening café from @image2.');
  assert.ok(validateWritten(twice, r, { tags: ['image1', 'image2'] }).some((e) => /place tag @image2 is written 2 times/.test(e)));
  // A whole tag only: @image20 is not the place tag; the tag outside References is an error too (Codex x120).
  assert.ok(!validateWritten(once.replace('Scene: an evening café.', 'Scene: an evening café, like @image20.'), r, { tags: ['image1', 'image2'] }).some((e) => /place tag/.test(e)));
  const moved = once.replace('References: @image2 is the place', 'References: The café is the place').replace('Scene: an evening café.', 'Scene: the evening café @image2.');
  assert.ok(validateWritten(moved, r, { tags: ['image1', 'image2'] }).some((e) => /place tag @image2 is not in the References line/.test(e)));
  // A thing from another picture (an object picture) is never quiet.
  const o = structuredClone(a);
  o.scene.references.push({ tag: '@image3', role: 'object' });
  o.scene.entities.find((e) => e.id === 'shelves').refTag = '@image3';
  assert.equal(run(o).writerView.layers.find((l) => l.names.includes('the wall shelves')).byColour, undefined);
  // "bar" is not "bartender".
  const t = structuredClone(a);
  t.scene.entities.find((e) => e.id === 'shelves').names = ['the bar'];
  t.authorFacts.push({ id: 'u9', block: 'subject', original: 'a bartender', normalized: 'A bartender.' });
  assert.equal(run(t).writerView.layers.find((l) => l.names.includes('the bar')).byColour, true);
  // The sun behind her as the camera sees it.
  const d = cafe();
  d.scene.environment = { ...d.scene.environment, insideOutside: 'exterior', placeType: 'park', timeOfDay: 'day' };
  d.scene.emitters.push({ id: 'sun', kind: 'sun', coordMode: 'incoming-direction', sceneCoord: { bearing: 'axis-forward', radius: 'far', elevation: 'high' }, state: 'on', hardness: 'hard', size: 'point' });
  assert.equal(run(d).writerView.place.sunFrom, 'behind');
  d.scene.emitters.find((m) => m.id === 'sun').sceneCoord.bearing = 'axis-back';
  assert.equal(run(d).writerView.place.sunFrom, 'front');
});

test('Gate 1b E: the place itself stays a wash even when it is required (never out of frame), so the night plan can replace it', () => {
  const req = cafe(); req.shot.entities.find((x) => x.entityId === 'shelves').presence = 'required';
  req.scene.environment.placeObjectId = 'shelves';
  const sh = run(req).writerView.layers.find((l) => l.names.includes('the wall shelves'));
  assert.equal(sh.byColour, true);
  // Codex x167/x168: at the focus the shot map leaves it (a day or deep shot may want it readable); a night plan makes it
  // the wash (crew.js placeAsWash).
  const r2 = cafe(); const e = r2.shot.entities.find((x) => x.entityId === 'shelves'); e.presence = 'required'; e.depthLayer = 'focus';
  r2.scene.environment.placeObjectId = 'shelves';
  const m2 = run(r2);
  const l2 = m2.writerView.layers.find((l) => l.names.includes('the wall shelves'));
  assert.ok(l2 && !l2.byColour, 'left readable by the shot map');
  assert.ok(m2.check.layerNames.includes('the wall shelves'));
  assert.equal(placeAsWash(m2.writerView, m2.check, r2), true);
  const w2 = m2.writerView.layers.find((l) => l.names.includes('the wall shelves'));
  assert.deepEqual([w2.byColour, w2.names], [true, ['the wall shelves']]);
  assert.ok(!m2.check.layerNames.includes('the wall shelves'), 'no longer required by name');
  // Merged with another required thing: that thing keeps its own layer (Codex x169).
  const v3 = { layers: [{ names: ['the wall shelves', 'the exit sign'], where: 'at the focus', looks: 'clearly readable' }] };
  const c3 = { layerNames: ['the wall shelves'] };
  placeAsWash(v3, c3, r2);
  assert.deepEqual(v3.layers.map((l) => [l.names, !!l.byColour]), [[['the exit sign'], false], [['the wall shelves'], true]]);
  assert.deepEqual(c3.layerNames, ['the exit sign'], 'the sign is now checked by its own name');
});

test('Codex x171: a position without its distance says the height only; a direct light keeps its own source direction', () => {
  const cam = { bearing: 'axis-back', radius: 'near', elevation: 'level' };
  assert.equal(frameDirection({ bearing: 'axis-forward', radius: null, elevation: 'overhead' }, cam).words, 'from above');
  assert.match(frameDirection({ bearing: 'axis-forward', radius: 'mid', elevation: 'overhead' }, cam, { subject: { bearing: 'centre' } }).words, /behind/);
  assert.equal(frameDirection({ bearing: 'axis-forward', radius: 'mid', elevation: 'overhead' }, cam).words, 'from above', 'an unplaced subject: no side (Codex x172)');
  assert.equal(frameDirection({ bearing: 'axis-forward', radius: 'mid', elevation: 'overhead' }, null, { subject: { bearing: 'centre' } }).words, 'from above', 'an unplaced camera: no side');
  assert.equal(frameDirection({ bearing: 'axis-forward', radius: 'mid', elevation: 'overhead' }, cam, { subject: { bearing: 'axis-left', radius: null } }).words, 'from above', 'a subject with a side but no distance: no side (Codex x174)');
  assert.match(frameDirection({ bearing: 'axis-forward', radius: null, elevation: 'high' }, cam, { mode: 'incoming-direction' }).words, /behind/, 'the sun keeps its incoming direction');
  // A department's own direction does not move a real source.
  const r = run(cafe(), planOf({ contributions: [{ id: 'k', kind: 'direct', role: 'key', emitterId: 'lamp', sceneDirection: { bearing: 'axis-back', radius: 'near', elevation: 'level' }, targetResults: [{ entityId: 'woman', surfaceId: 'face', effect: 'Warm light on her cheek.' }] }] }));
  const k = r.writerView.lightingResults.find((l) => l.results.some((x) => /cheek/.test(x)));
  assert.ok(k && !/front/.test(k.direction), k?.direction);
});

test('Codex x186: a light fixture with no known place is not put in the frame by a region the director chose', () => {
  const a = cafe();
  a.scene.emitters.find((m) => m.entityId === 'pendant').sceneCoord = { bearing: null, radius: null, elevation: 'overhead' };
  const ent = a.scene.entities.find((e) => e.id === 'pendant'); if (ent) ent.sceneCoord = { bearing: null, radius: null, elevation: 'overhead' };
  const sh = a.shot.entities.find((x) => x.entityId === 'pendant');
  if (sh) { sh.presence = 'allowed'; sh.screenRegion = 'top-right'; sh.frameState = 'unknown'; }
  else a.shot.entities.push({ entityId: 'pendant', presence: 'allowed', frameState: 'unknown', screenRegion: 'top-right', depthLayer: 'background' });
  assert.equal(item(run(a), 'pendant').state, 'offFrame');
  // Asked for by the author: seen.
  a.shot.entities.find((x) => x.entityId === 'pendant').presence = 'required';
  assert.equal(item(run(a), 'pendant').state, 'visible');
});
