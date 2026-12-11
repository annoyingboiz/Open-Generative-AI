// Golden code-owned light sentences per case (Denis 11.12, Gate 1f, Codex x216): a change made for one kind of scene may
// never silently change another. Every sentence here is compared byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightPlan, placedLight, glowManifest, LIBRARY, libraryMismatch } from '../src/crew.js';

const V = () => ({ focus: { target: 'the woman', mode: 'shallow' }, visibleEmitters: [] });
const PEND = (id, ent, colour = 'warm') => ({ id, entityId: ent, kind: 'pendant lamp', state: 'on', source: 'reference-observation', colour });
const PIC = (id, name) => ({ id, name, kind: 'light-fixture', refTag: '@image2', source: 'reference-observation' });
// Scene A of Gate 1f: an evening café from a place picture, its two pendants, nothing placed by the director.
const A = ({ references = [{ tag: '@image1', role: 'character' }, { tag: '@image2', role: 'place' }], env = {}, entities = [], emitters = null } = {}) => ({
  scene: {
    environment: { placeType: 'café', timeOfDay: 'evening', insideOutside: 'interior', ...env },
    references,
    entities: [{ id: 'woman', name: 'the woman', kind: 'person', sceneCoord: { bearing: 'centre' } }, PIC('p1', 'the left pendant lamp'), PIC('p2', 'the right pendant lamp'), ...entities],
    emitters: emitters || [PEND('l1', 'p1'), PEND('l2', 'p2')],
  },
  shot: { camera: { coord: { bearing: 'axis-back', radius: 'mid' }, lookAtEntityId: 'woman' } },
});
const A_BG = 'Behind the woman the café falls darker than her face: its light fades from a faint warm patch behind her shoulder into near-black edges.';
const A_GUARD = "Only the café's own two pendant lamps may glow in the frame; no other light source is visible in the frame.";
const A_GRADE = 'Deep blacks anchor the room; only the shadow-side eye and hair edge keep faint detail, the corners fall toward black, and the pendant lamps keep their warm colour through a soft highlight roll-off.';
// The director's selection of a library entry (Codex x231): the tested wording comes only from it.
const G1D = { entryId: 'g1d-referenced-place-low-v1' };
const G1F = { entryId: 'g1f-contained-key-dark-v1' };
const plan = (an, o = {}) => { const p = lightPlan(V(), an, o); return p && { ...p }; };

test('golden A: the director selected the Gate 1d entry → its sentences byte for byte', () => {
  assert.deepEqual(plan(A(), { selection: G1D }), { scheme: 'g1d-referenced-place-low-v1', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE });
});

test('golden (x231): no selection → only the computed source guard, whatever the time, the interior or the picture', () => {
  for (const env of [{}, { timeOfDay: 'night' }, { timeOfDay: 'day' }, { insideOutside: 'exterior' }]) assert.deepEqual(plan(A({ env })), { scheme: 'sources', guard: A_GUARD }, JSON.stringify(env));
  assert.equal(plan(A({ emitters: [] })), null, 'no source on: nothing from our code');
});

test('golden: a background-piece picture and several place pictures take the same picture entry', () => {
  const bp = plan(A({ references: [{ tag: '@image2', role: 'background-piece', placement: 'the wall behind her' }] }), { selection: G1D });
  assert.deepEqual(bp, { scheme: 'g1d-referenced-place-low-v1', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE });
  const several = plan(A({ references: [{ tag: '@image2', role: 'place' }, { tag: '@image3', role: 'place' }, { tag: '@image4', role: 'background-piece' }] }), { selection: G1D });
  assert.deepEqual(several, { scheme: 'g1d-referenced-place-low-v1', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE });
});

test('golden: the same scene without a place picture and the Gate 1f entry keeps its sentences byte for byte', () => {
  const p = plan(A({ references: [{ tag: '@image1', role: 'character' }] }), { selection: G1F });
  assert.deepEqual(p, {
    scheme: 'g1f-contained-key-dark-v1',
    replacesLayer: true,
    background: 'Everything behind the woman stays much darker than her face and falls toward near-black at the frame edges.',
    guard: 'Only the two pendant lamps may glow in the frame; no other light source is visible in the frame.',
    grade: 'Deep blacks anchor the frame; only the shadow-side eye and hair edge keep faint detail, the frame edges fall toward black, and the pendant lamps keep their warm colour through a soft highlight roll-off.',
  });
});

test('golden (x231): an exterior has no library wording — the source guard only', () => {
  const an = A({ env: { placeType: 'street', insideOutside: 'exterior', timeOfDay: 'night' }, entities: [PIC('s1', 'the street lamp')], emitters: [{ id: 'l9', entityId: 's1', kind: 'street lamp', state: 'on', source: 'reference-observation', colour: 'warm' }] });
  assert.deepEqual(plan(an), { scheme: 'sources', guard: "Only the street's own single street lamp may glow in the frame; no other light source is visible in the frame." });
  assert.deepEqual(libraryMismatch(LIBRARY.entries.find((e) => e.id === 'g1d-referenced-place-low-v1'), { intents: { overallLevel: 'low', faceOverBackground: 'much-brighter', backgroundReadability: 'large-shapes-only' }, analysis: an }), ['the entry is for interior']);
});

test('golden (x231): an entry is refused where the director\'s decision or the scene does not match it exactly', () => {
  const e1d = LIBRARY.entries.find((e) => e.id === 'g1d-referenced-place-low-v1');
  const e1f = LIBRARY.entries.find((e) => e.id === 'g1f-contained-key-dark-v1');
  const dark = { overallLevel: 'low', faceOverBackground: 'much-brighter', backgroundReadability: 'large-shapes-only' };
  assert.deepEqual(libraryMismatch(e1d, { intents: dark, analysis: A() }), []);
  assert.deepEqual(libraryMismatch(e1f, { intents: dark, analysis: A({ references: [{ tag: '@image1', role: 'character' }] }) }), []);
  assert.equal(libraryMismatch(e1f, { intents: dark, analysis: A() }).length, 1, 'a place picture: never the no-picture entry');
  assert.equal(libraryMismatch(e1d, { intents: dark, analysis: A({ references: [{ tag: '@image1', role: 'character' }] }) }).length, 1);
  for (const over of [{ overallLevel: 'mid' }, { faceOverBackground: 'similar' }, { backgroundReadability: 'soft-detail' }, { overallLevel: null }]) assert.ok(libraryMismatch(e1d, { intents: { ...dark, ...over }, analysis: A() }).length, JSON.stringify(over));
});

test('golden: a picture with three kinds of its own sources names all three (no slice to two)', () => {
  const an = A({ entities: [PIC('w1', 'the window'), PIC('c1', 'the candle')], emitters: [PEND('l1', 'p1'), { id: 'lw', entityId: 'w1', kind: 'window', state: 'on', source: 'reference-observation', colour: 'warm' }, { id: 'lc', entityId: 'c1', kind: 'candle', state: 'on', source: 'reference-observation', colour: 'warm' }] });
  assert.match(plan(an).guard, /^Only the café's own pendant lamp, window and candle may glow in the frame;/);
});

test('golden: a known tone is never lent to a source of unknown colour', () => {
  assert.match(plan(A({ emitters: [PEND('l1', 'p1', 'warm'), PEND('l2', 'p2', '')] }), { selection: G1D }).grade, /the pendant lamps keep their own colours through a soft highlight roll-off\.$/);
});

test('golden (x230 P0/P1): only sources on in this shot are guarded, each with its place in this shot', () => {
  const anc = A({ emitters: [{ ...PEND('l1', 'p1'), anchor: 'over the counter' }, { ...PEND('l2', 'p2'), anchor: 'over the counter' }] });
  assert.equal(plan(anc, { frameOf: () => ({ state: 'visible', behind: true }) }).guard, "Only the café's own two pendant lamps, over the counter behind her, far behind the focus, may glow in the frame; no other light source is visible in the frame.");
  assert.equal(plan(anc, { frameOf: () => ({ state: 'visible', behind: true }), offNames: ['the counter'] }).guard, "Only the café's own two pendant lamps, behind her, far behind the focus, may glow in the frame; no other light source is visible in the frame.", 'an anchor out of frame is never named');
  assert.equal(plan(anc, { frameOf: () => ({ state: 'offFrame' }) }), null, 'a source out of this frame cannot glow in it');
  assert.equal(plan(A({ emitters: [{ ...PEND('l1', 'p1'), state: 'off' }, { ...PEND('l2', 'p2'), state: 'off' }] })), null, 'the director turned them off for this shot (a day shot from a night picture)');
});

test('golden: a picture plus a lamp the director placed — the linked sentence alone places it and says what else may glow', () => {
  const placed = (mode, region = null) => ({ id: 'la', entityId: 'f1', kind: 'ceiling lamp', state: 'on', source: 'user-text', colour: 'warm white', placementId: 'PL1', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'overhead' }, placed: { mode, region, family: 'shielded-downward-emitter', frameShare: 'small', heightVsHead: 'head-plus-near' } });
  const mk = (mode, region) => A({ entities: [{ id: 'f1', name: 'ceiling lamp', kind: 'object', source: 'user-text' }], emitters: [PEND('l1', 'p1'), PEND('l2', 'p2'), placed(mode, region)] });
  const hid = plan(mk('hidden'), { selection: G1D });
  assert.equal(hid.guard, A_GUARD, 'a hidden placed lamp is not in the guard');
  assert.doesNotMatch(JSON.stringify(hid), /ceiling/);
  assert.equal(placedLight(V(), mk('hidden')).sentences.length, 1);
  const vis = plan(mk('visible', 'upper-left'), { selection: G1D });
  assert.equal(vis.guard, undefined, 'the shown lamp\'s own sentence says what else may glow (named once, Codex x231)');
  const s = placedLight(V(), mk('visible', 'upper-left'), { manifest: glowManifest(V(), mk('visible', 'upper-left')) }).sentences[0];
  assert.match(s, /; besides it, only the café's own two pendant lamps may glow in the frame, and no other light source is visible in the frame\.$/);
  assert.equal((s.match(/\blamps?\b/g) || []).length, 2, 'the shown lamp once, the café\'s lamps once');
});

test('golden (x218): with only placed sources the picture patch has no borrowed tone; a placed picture lamp is not the picture\'s own', () => {
  const placedPic = (mode) => ({ ...PEND('l1', 'p1', 'warm'), placementId: 'PL1', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'overhead' }, placed: { mode, region: mode === 'visible' ? 'upper-left' : null, family: 'shielded-downward-emitter', frameShare: 'small', heightVsHead: 'head-plus-near' } });
  const hid = plan(A({ emitters: [placedPic('hidden')] }), { selection: G1D });
  assert.equal(hid.background, 'Behind the woman the café falls darker than her face: its light fades from a faint patch behind her shoulder into near-black edges.');
  assert.equal(hid.guard, undefined);
  assert.equal(plan(A({ emitters: [placedPic('visible')] })), null, 'the shown placed lamp is said by its own sentence');
});

test('golden: the picture flag never reaches the writer', () => {
  assert.equal(JSON.stringify(lightPlan(V(), A(), { selection: G1D })).includes('picture'), false);
  assert.deepEqual(Object.keys(lightPlan(V(), A(), { selection: G1D })), ['scheme', 'replacesLayer', 'background', 'guard', 'grade']);
});

test('golden (x221): a lamp seen only in a character picture is not the place\'s own', () => {
  const an = A({ entities: [{ id: 'c1', name: 'the desk lamp', kind: 'light-fixture', refTag: '@image1', source: 'reference-observation' }], emitters: [{ id: 'lc', entityId: 'c1', kind: 'desk lamp', state: 'on', source: 'reference-observation', colour: 'warm' }] });
  assert.equal(plan(an).guard, 'Only the single desk lamp may glow in the frame; no other light source is visible in the frame.');
});

test('golden (x224/x231 P3): a shown lamp hangs between the camera and her, by her eye line, seen whole with its share of the frame — never sized against the head', async () => {
  const { placedLight: PLx } = await import('../src/crew.js');
  const vis = { ...PEND('l1', 'p1'), source: 'user-text', placementId: 'PL1', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'overhead' }, placed: { mode: 'visible', region: 'upper-left', family: 'shielded-downward-emitter', frameShare: 'quarter', heightVsHead: 'head-plus-near' } };
  const s = PLx(V(), A({ references: [{ tag: '@image1', role: 'character' }], emitters: [vis] })).sentences[0];
  assert.equal(s, 'The single lamp with an opaque shade that opens downward hangs between the camera and the woman, above her eye line, in the upper left of the frame; it is seen whole, its top rim included, with clear space above it, and spans about a quarter of the frame; its open underside points toward her, and its contained warm pool of light falls on her screen-left brow and cheek, ending just behind her.');
  assert.doesNotMatch(s, /above her head|just above|size of her head/);
});

test('golden (x224): a lamp shown whole in the upper frame with a top edge just above the head is a hard problem', async () => {
  const { validateCrew, isHardProblem } = await import('../src/crew.js');
  const map = { check: { allFacts: [], facts: [], lightPlan: [], placeTags: [], layerNames: [], emitterNames: [], quietNames: [], lightResults: [], keyResults: [], offNames: [], anchors: [] }, writerView: {} };
  const res = validateCrew('Framing: Waist-up shot. Top edge of the frame just above the head, bottom edge at the waist. The single lamp hangs between the camera and the woman, above her eye line, in the upper left of the frame; it is seen whole, its top rim included.', map);
  const hits = [...(res.hard || []), ...(res.soft || []), ...(Array.isArray(res) ? res : [])].filter((p) => /lamp shown whole/.test(p));
  assert.ok(hits.length && hits.every(isHardProblem), JSON.stringify(res).slice(0, 300));
});

test('golden (x224): a checkout display is a prop, never a fixture that must be on or off', async () => {
  const { canonicalKind } = await import('../src/scene-portrait.js');
  assert.equal(canonicalKind('checkout display'), 'screen');
  assert.equal(canonicalKind('display case'), 'lightbox');
});

test('golden (x225): display words — a hyphenated display-case stays a lightbox; a display is a screen', async () => {
  const { canonicalKind } = await import('../src/scene-portrait.js');
  assert.equal(canonicalKind('display-case'), 'lightbox');
  assert.equal(canonicalKind('the checkout display'), 'screen');
});

test('golden (x226): plural display cases stay lightboxes', async () => {
  const { canonicalKind } = await import('../src/scene-portrait.js');
  assert.equal(canonicalKind('display cases'), 'lightbox');
  assert.equal(canonicalKind('display-cases'), 'lightbox');
});

test('x231 P4/P5: the modelling sentence is required, the director\'s degree, by screen side, from a key in front of or beside her', async () => {
  const { checkModelling } = await import('../src/crew.js');
  const an = A(); an.scene.emitters = [{ id: 'k', entityId: 'p1', kind: 'pendant lamp', state: 'on', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'high' } }, { id: 'b', entityId: 'p2', kind: 'pendant lamp', state: 'on', sceneCoord: { bearing: 'axis-forward', radius: 'far', elevation: 'high' } }];
  an.shot.camera.coord = { bearing: 'axis-back', radius: 'mid', elevation: 'level' };
  const face = [{ entityId: 'woman', surfaceId: 'face', effect: 'warm light on her brow and cheek' }];
  const plan = { contributions: [{ id: 'c1', kind: 'direct', role: 'key', emitterId: 'k', targetResults: face }, { id: 'c2', kind: 'direct', role: 'key', emitterId: 'b', targetResults: face }, { id: 'c3', kind: 'direct', role: 'fill', emitterId: 'k', targetResults: face }] };
  const dir = (modelling = 'strong') => ({ lightIntents: { modelling, faceOverBackground: 'brighter' } });
  const ok = (side, over = {}) => ({ keyContributionId: 'c1', litScreenSide: side, degree: 'strong', text: `Warm light from screen-${side} lights her screen-${side} brow and cheek; her screen-${side === 'left' ? 'right' : 'left'} cheek stays clearly darker.`, ...over });
  const side = ['left', 'right'].find((s) => { try { checkModelling(ok(s), { plan, director: dir(), analysis: an }); return true; } catch { return false; } });
  assert.ok(side, 'one side is the key\'s');
  const other = side === 'left' ? 'right' : 'left';
  assert.throws(() => checkModelling(ok(other), { plan, director: dir(), analysis: an }), /lights her from screen-/);
  assert.throws(() => checkModelling(null, { plan, director: dir(), analysis: an }), /missing/);
  assert.throws(() => checkModelling(ok(side, { degree: 'gentle' }), { plan, director: dir(), analysis: an }), /director's: strong/);
  assert.throws(() => checkModelling(ok(side, { keyContributionId: 'c2' }), { plan, director: dir(), analysis: an }), /behind her/);
  assert.throws(() => checkModelling(ok(side, { text: 'The pendant lamp lights her screen-' + side + ' cheek; her screen-' + (side === 'left' ? 'right' : 'left') + ' cheek stays darker.' }), { plan, director: dir(), analysis: an }), /lamp or fixture/);
  assert.throws(() => checkModelling(ok(side, { text: `Light lights her ${side} cheek; screen-${side} brow; her other side darker.` }), { plan, director: dir(), analysis: an }), /own left or right/);
  assert.equal(checkModelling(null, { plan, director: dir('flat'), analysis: an }), null, 'flat: none');
  assert.throws(() => checkModelling(ok(side, { keyContributionId: 'c3' }), { plan, director: dir(), analysis: an }), /is not the key/);
  assert.throws(() => checkModelling(ok(side, { text: `Warm light from screen-${side} lights her screen-${side} brow and cheek, softly and warmly.` }), { plan, director: dir(), analysis: an }), /darker screen side/);
  const back = { ...an, shot: { ...an.shot, entities: [{ entityId: 'woman', faceOrientation: 'back to camera' }] } };
  assert.equal(checkModelling(null, { plan, director: dir(), analysis: back }), null, 'her back: no face to shape');
});

test('x231 P2: the place signature names two or three large parts of the place picture, where they sit — never a lamp, a small thing or a person', async () => {
  const { placeSignature } = await import('../src/crew.js');
  const an = A({ entities: [{ id: 'ww', name: 'the window wall', kind: 'architecture', refTag: '@image2' }, { id: 'sh', name: 'the shelves', kind: 'architecture', refTag: '@image2' }, { id: 'ct', name: 'the counter', kind: 'architecture', refTag: '@image2' }, { id: 'cup', name: 'the cups', kind: 'prop', refTag: '@image2' }] });
  const REG = { ww: 'left', sh: 'centre', ct: 'upper-right', cup: 'right', p1: 'upper-right' };
  const map = { debug: { F: 100, items: ['ww', 'sh', 'ct', 'cup', 'p1'].map((id) => ({ id, state: 'visible', z: [400, 600], region: REG[id] })) } };
  const sig = (anchors) => placeSignature({ anchors }, an, map, V());
  assert.deepEqual(sig([{ objectId: 'ww', screenRegion: 'left' }, { objectId: 'sh', screenRegion: 'centre' }, { objectId: 'ct', screenRegion: 'right' }]), { sentence: 'Behind her, the café keeps its layout: the window wall at frame left, the shelves in the middle of the frame and the counter at frame right.', names: ['the window wall', 'the shelves', 'the counter'] });
  assert.match(sig([{ objectId: 'ww', screenRegion: 'left' }, { objectId: 'cup', screenRegion: 'right' }]).why, /cups: a small thing/, 'a small thing');
  assert.doesNotMatch(sig([{ objectId: 'ww', screenRegion: 'left' }, { objectId: 'p1', screenRegion: 'right' }]).sentence, /lamp/, 'a lamp');
  assert.equal(sig([{ objectId: 'ww', screenRegion: 'left' }]).sentence, 'Behind her, the café keeps its layout: the window wall at frame left.', 'one part the shot shows is still said');
  assert.equal(sig([{ objectId: 'ww', screenRegion: 'left' }, { objectId: 'cup', screenRegion: 'right' }]).sentence, 'Behind her, the café keeps its layout: the window wall at frame left.', 'the cup is left out, the wall stays');
  assert.equal(sig([{ objectId: 'ww', screenRegion: 'right' }, { objectId: 'sh', screenRegion: 'centre' }]).sentence, 'Behind her, the café keeps its layout: the shelves in the middle of the frame.', 'a side the shot does not give is left out');
  assert.ok(placeSignature({ anchors: [{ objectId: 'ww', screenRegion: 'left' }, { objectId: 'sh', screenRegion: 'centre' }] }, A({ references: [{ tag: '@image1', role: 'character' }] }), map, V())?.why, 'no place picture');
});

test('x233: an author-set state keeps its authority; the signature takes two or three parts and only a sided or centre region', async () => {
  const { withShotStates } = await import('../src/scene-portrait.js');
  const { placeSignature } = await import('../src/crew.js');
  const p = { sources: [{ id: 's1', kind: 'pendant lamp', state: 'on', stateAuthority: 'author', renderPolicy: 'source-and-results' }] };
  const r = withShotStates(p, [{ sourceId: 's1', state: 'on', colour: 'cool' }]);
  assert.equal(r.portrait.sources[0].stateAuthority, 'author'); assert.equal(r.changed.length, 0);
  assert.throws(() => withShotStates(p, [{ sourceId: 's1', state: 'off' }]), /author set its state/);
  assert.throws(() => withShotStates(p, []), /missing s1/);
  const an = A({ entities: ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `the ${id} wall`, kind: 'architecture', refTag: '@image2' })) });
  const map = (rg) => ({ debug: { F: 100, items: ['a', 'b', 'c', 'd'].map((id) => ({ id, state: 'visible', z: [400, 600], region: rg[id] })) } });
  const four = ['a', 'b', 'c', 'd'].map((id) => ({ objectId: id, screenRegion: 'left' }));
  assert.ok(placeSignature({ anchors: four }, an, map({ a: 'left', b: 'left', c: 'left', d: 'left' }), V())?.why, 'four parts');
  assert.ok(placeSignature({ anchors: [{ objectId: 'a', screenRegion: 'left' }, { objectId: 'b', screenRegion: 'centre' }] }, an, map({ a: 'left', b: 'edge' }), V())?.why, 'edge is not the middle');
});

test('dry run 11.12: a sun with no direction gets the director\'s direction for the shot; never over a given one', async () => {
  const { withShotStates } = await import('../src/scene-portrait.js');
  const p = { sources: [{ id: 'sun', kind: 'sun', coordMode: 'incoming-direction', state: 'on', stateAuthority: 'author', renderPolicy: 'source-and-results', sceneCoord: { bearing: null, radius: null, elevation: 'high' } }] };
  assert.throws(() => withShotStates(p, [{ sourceId: 'sun', state: 'on' }]), /has no direction/);
  const r = withShotStates(p, [{ sourceId: 'sun', state: 'on', direction: { bearing: 'forward-left', elevation: 'high' } }]);
  assert.equal(r.portrait.sources[0].sceneCoord.bearing, 'forward-left'); assert.equal(r.portrait.sources[0].stateAuthority, 'author');
  const q = { sources: [{ ...p.sources[0], sceneCoord: { bearing: 'axis-left', radius: 'infinite', elevation: 'high' } }] };
  assert.throws(() => withShotStates(q, [{ sourceId: 'sun', state: 'on', direction: { bearing: 'forward-left' } }]), /only for a sun or sky with none/);
});

test('dry run 11.12: no other sentence lights the darker cheek of the modelling sentence', async () => {
  const { validateCrew, isHardProblem } = await import('../src/crew.js');
  const M = 'Light from screen-left lights her screen-left cheek, while her screen-right cheek stays clearly darker.';
  const map = { check: { allFacts: [], facts: [], lightPlan: [M], placeTags: [], layerNames: [], emitterNames: [], quietNames: [], lightResults: [], keyResults: [], offNames: [], anchors: [], modelling: { text: M, lit: 'left' } }, writerView: {} };
  const hits = (t) => { const r = validateCrew(t, map); return [...(r.hard || []), ...(Array.isArray(r) ? r : [])].filter((p) => /darker cheek/.test(p)); };
  assert.ok(hits(`Style: ${M} Soft daylight from the right shapes her screen-right cheek with a broad edge.`).every(isHardProblem));
  assert.equal(hits(`Style: ${M} Soft daylight from the right shapes her screen-right cheek with a broad edge.`).length, 1);
  assert.equal(hits(`Style: ${M} Her screen-right cheek keeps detail in the shadow.`).length, 0);
});
