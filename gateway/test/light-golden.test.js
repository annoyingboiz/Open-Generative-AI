// Golden code-owned light sentences per case (Denis 11.12, Gate 1f, Codex x216): a change made for one kind of scene may
// never silently change another. Every sentence here is compared byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightPlan, placedLight } from '../src/crew.js';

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
const DARK_WISH = { faceOverBackground: 'much-brighter', backgroundReadability: 'large-shapes-only' };
const plan = (an, o = {}) => { const p = lightPlan(V(), an, { level: 'low', intents: DARK_WISH, ...o }); return p && { ...p }; };

test('golden A: one place picture, its two pendants → the Gate 1d sentences byte for byte', () => {
  assert.deepEqual(plan(A()), { scheme: 'night-interior', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE });
});

test('golden A: a background-piece picture and several place pictures take the same picture wording, never the no-picture night', () => {
  const bp = plan(A({ references: [{ tag: '@image2', role: 'background-piece', placement: 'the wall behind her' }] }));
  assert.deepEqual(bp, { scheme: 'night-interior', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE });
  const several = plan(A({ references: [{ tag: '@image2', role: 'place' }, { tag: '@image3', role: 'place' }, { tag: '@image4', role: 'background-piece' }] }));
  assert.deepEqual(several, { scheme: 'night-interior', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE });
});

test('golden: the same scene without a place picture keeps the no-picture night byte for byte', () => {
  const p = plan(A({ references: [{ tag: '@image1', role: 'character' }] }));
  assert.deepEqual(p, {
    replacesLayer: true,
    guard: 'Only the two pendant lamps may glow in the frame; no other light source is visible in the frame.',
    grade: 'Deep blacks anchor the frame; only the shadow-side eye and hair edge keep faint detail, the frame edges fall toward black, and the pendant lamps keep their warm colour through a soft highlight roll-off.',
    scheme: 'night-interior',
    background: 'Everything behind the woman stays much darker than her face and falls toward near-black at the frame edges.',
  });
});

test('golden: an exterior with a place picture keeps the picture-aware night', () => {
  const an = A({ env: { placeType: 'street', insideOutside: 'exterior', timeOfDay: 'night' }, entities: [PIC('s1', 'the street lamp')], emitters: [{ id: 'l9', entityId: 's1', kind: 'street lamp', state: 'on', source: 'reference-observation', colour: 'warm' }] });
  assert.deepEqual(plan(an, { lightsBehind: true }), {
    scheme: 'night-exterior', replacesLayer: true,
    background: 'Behind the woman the street falls darker than her face: its lights dissolve into soft glowing shapes in the dark.',
    guard: "Only the street's own single street lamp may glow in the frame; no other light source is visible in the frame.",
    grade: 'Deep blacks anchor the night; only the shadow-side eye and hair edge keep faint detail, and the single street lamp keeps its colour through a soft highlight roll-off.',
  });
});

test('golden: a picture with three kinds of its own sources names all three (no slice to two)', () => {
  const an = A({ entities: [PIC('w1', 'the window'), PIC('c1', 'the candle')], emitters: [PEND('l1', 'p1'), { id: 'lw', entityId: 'w1', kind: 'window', state: 'on', source: 'reference-observation', colour: 'warm' }, { id: 'lc', entityId: 'c1', kind: 'candle', state: 'on', source: 'reference-observation', colour: 'warm' }] });
  assert.match(plan(an).guard, /^Only the café's own pendant lamp, window and candle may glow in the frame;/);
});

test('golden: a known tone is never lent to a source of unknown colour', () => {
  assert.match(plan(A({ emitters: [PEND('l1', 'p1', 'warm'), PEND('l2', 'p2', '')] })).grade, /the pendant lamps keep their own colours through a soft highlight roll-off\.$/);
});

test('golden: a picture plus a lamp the director placed — the linked sentence alone places it; no old where/allOut clauses', () => {
  const placed = (mode, region = null) => ({ id: 'la', entityId: 'f1', kind: 'ceiling lamp', state: 'on', source: 'user-text', colour: 'warm white', placementId: 'PL1', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'overhead' }, placed: { mode, region, family: 'shielded-downward-emitter', bodySize: 'head-scale', heightVsHead: 'head-plus-near' } });
  const mk = (mode, region) => A({ entities: [{ id: 'f1', name: 'ceiling lamp', kind: 'object', source: 'user-text' }], emitters: [PEND('l1', 'p1'), PEND('l2', 'p2'), placed(mode, region)] });
  const hid = plan(mk('hidden'));
  assert.equal(hid.guard, A_GUARD, 'a hidden placed lamp is not in the guard');
  assert.doesNotMatch(JSON.stringify(hid), /fully inside the frame|stays outside the frame|ceiling/);
  assert.equal(placedLight(V(), mk('hidden')).sentences.length, 1);
  const vis = plan(mk('visible', 'upper-left'));
  assert.equal(vis.guard, "Only the café's two pendant lamps and ceiling lamp may glow in the frame; no other light source is visible in the frame.", 'a visible placed lamp may glow; then not all are the picture\'s own');
  assert.doesNotMatch(JSON.stringify(vis), /fully inside the frame|upper left/);
});

test('golden (x218): with only placed sources the picture patch has no borrowed tone; a placed picture lamp is not the picture\'s own', () => {
  const placedPic = (mode) => ({ ...PEND('l1', 'p1', 'warm'), placementId: 'PL1', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'overhead' }, placed: { mode, region: mode === 'visible' ? 'upper-left' : null, family: 'shielded-downward-emitter', bodySize: 'head-scale', heightVsHead: 'head-plus-near' } });
  const hid = plan(A({ emitters: [placedPic('hidden')] }));
  assert.equal(hid.background, 'Behind the woman the café falls darker than her face: its light fades from a faint patch behind her shoulder into near-black edges.');
  assert.equal(hid.guard, undefined);
  const vis = plan(A({ emitters: [placedPic('visible')] }));
  assert.equal(vis.guard, "Only the café's single pendant lamp may glow in the frame; no other light source is visible in the frame.");
});

test('golden: the picture flag never reaches the writer', () => {
  assert.equal(JSON.stringify(lightPlan(V(), A(), { level: 'low', intents: DARK_WISH })).includes('picture'), false);
});

test('golden (x217): without a place picture the dark wording follows the director\'s level, never the time of day', () => {
  const noPic = (tod) => A({ references: [{ tag: '@image1', role: 'character' }], env: { timeOfDay: tod } });
  for (const level of ['mid', 'high', null]) assert.equal(lightPlan(V(), noPic('night'), { level }), null, `night, level ${level}: no dark wording`);
  const day = lightPlan(V(), noPic('day'), { level: 'low', intents: DARK_WISH });
  assert.equal(day.background, 'Everything behind the woman stays much darker than her face and falls toward near-black at the frame edges.', 'a dark frame by day when the director decides it');
});

test('golden (picture rule): a place picture and a mid/high frame, or day → only the picture\'s own sources may glow; no background, no grade', () => {
  for (const level of ['mid', 'high']) assert.deepEqual(plan(A(), { level }), { scheme: 'picture-own-sources', guard: A_GUARD });
  assert.deepEqual(plan(A({ env: { timeOfDay: 'day' } })), { scheme: 'picture-own-sources', guard: A_GUARD }, 'day + low: the dark night wording is night only');
  assert.equal(plan(A({ env: { timeOfDay: 'day' }, emitters: [] })), null, 'no source of its own: nothing from our code');
  assert.deepEqual(plan(A({ references: [{ tag: '@image2', role: 'place' }] }), { level: null }), { scheme: 'night-interior', replacesLayer: true, background: A_BG, guard: A_GUARD, grade: A_GRADE }, 'an answer with no level keeps the tested night');
});

test('golden (x219): the dark wording only when the director\'s own wishes agree; a day low frame is not called night', () => {
  const noPic = (tod = 'night') => A({ references: [{ tag: '@image1', role: 'character' }], env: { timeOfDay: tod } });
  for (const intents of [{ faceOverBackground: 'darker' }, { faceOverBackground: 'silhouette' }, { faceOverBackground: 'similar' }, { backgroundReadability: 'readable' }]) {
    assert.equal(lightPlan(V(), noPic(), { level: 'low', intents }), null, JSON.stringify(intents));
    assert.deepEqual({ ...lightPlan(V(), A(), { level: 'low', intents }) }, { scheme: 'picture-own-sources', guard: A_GUARD }, `picture: ${JSON.stringify(intents)}`);
  }
  assert.equal(lightPlan(V(), noPic(), { level: 'low', intents: DARK_WISH }).scheme, 'night-interior');
  assert.equal(lightPlan(V(), noPic(), { level: 'low', intents: { faceOverBackground: 'brighter', backgroundReadability: 'large-shapes-only' } }).scheme, 'night-interior', 'low + brighter + large shapes: the dark frame (deploy 221 dry runs)');
  for (const intents of [null, { faceOverBackground: 'much-brighter', backgroundReadability: 'soft-detail' }, { faceOverBackground: 'similar', backgroundReadability: 'large-shapes-only' }]) assert.equal(lightPlan(V(), noPic(), { level: 'low', intents }), null, `only exactly a much brighter face over large shapes (x221): ${JSON.stringify(intents)}`);
  assert.equal(lightPlan(V(), noPic('day'), { level: 'low', intents: DARK_WISH }).scheme, 'low-interior');
  // The bright words of the author no longer switch off a director's low frame without a picture (Codex x219 #1).
  assert.equal(lightPlan(V(), noPic(), { level: 'low', intents: DARK_WISH, authorText: 'soft fill light' }).scheme, 'night-interior');
});

test('golden (x221): a lamp seen only in a character picture is not the place\'s own', () => {
  const an = A({ entities: [{ id: 'c1', name: 'the desk lamp', kind: 'light-fixture', refTag: '@image1', source: 'reference-observation' }], emitters: [{ id: 'lc', entityId: 'c1', kind: 'desk lamp', state: 'on', source: 'reference-observation', colour: 'warm' }] });
  assert.equal(plan(an).guard, "Only the café's single desk lamp may glow in the frame; no other light source is visible in the frame.");
});

test('golden (x224): a shown lamp hangs between the camera and her, by her eye line; the automatic top edge gives it headroom', async () => {
  const { placedLight: PLx } = await import('../src/crew.js');
  const vis = { ...PEND('l1', 'p1'), source: 'user-text', placementId: 'PL1', sceneCoord: { bearing: 'back-left', radius: 'near', elevation: 'overhead' }, placed: { mode: 'visible', region: 'upper-centre', family: 'shielded-downward-emitter', bodySize: 'head-scale', heightVsHead: 'head-plus-near' } };
  const s = PLx(V(), A({ references: [{ tag: '@image1', role: 'character' }], emitters: [vis] })).sentences[0];
  assert.match(s, /^The single lamp with an opaque shade that opens downward hangs between the camera and the woman, above her eye line, fully inside the upper centre of the frame, and looks about the size of her head;/);
  assert.doesNotMatch(s, /above her head|just above/);
});

test('golden (x224): a lamp shown whole in the upper frame with a top edge just above the head is a hard problem', async () => {
  const { validateCrew, isHardProblem } = await import('../src/crew.js');
  const map = { check: { allFacts: [], facts: [], lightPlan: [], placeTags: [], layerNames: [], emitterNames: [], quietNames: [], lightResults: [], keyResults: [], offNames: [], anchors: [] }, writerView: {} };
  const res = validateCrew('Framing: Waist-up shot. Top edge of the frame just above the head, bottom edge at the waist. The single lamp hangs between the camera and the woman, above her eye line, fully inside the upper centre of the frame.', map);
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
