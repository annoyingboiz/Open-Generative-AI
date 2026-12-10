// Director placement of unplaced sources and the night template's count, frame place and colour (Denis 10.12, Codex x187).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsPlacement, normalizePlacements, applyPlacements, geometryPortrait, depthLayerOf, checkPlacementView } from '../src/light-placement.js';
import { lightPlan, toneOf } from '../src/crew.js';
import { ShotMapError } from '../src/shot-map.js';
import { lightBookFingerprint } from '../src/astra-contract.js';

const PORTRAIT = () => ({
  sources: [
    { id: 'lamp', kind: 'ceiling lamp', objectId: 'fixture', positionEvidence: 'height-only', sceneCoord: { elevation: 'high' }, state: 'on' },
    { id: 'win', kind: 'window', objectId: 'window', positionEvidence: 'side', sceneCoord: { bearing: 'axis-left', radius: 'mid', elevation: 'level' }, state: 'on' },
    { id: 'sun', kind: 'sun', positionEvidence: 'height-only', coordMode: 'incoming-direction', state: 'on' },
    { id: 'off', kind: 'desk lamp', positionEvidence: 'height-only', state: 'off' },
  ],
  objects: [{ id: 'fixture', kind: 'ceiling lamp', sceneCoord: { elevation: 'high' } }, { id: 'window', kind: 'window', sceneCoord: { bearing: 'axis-left', radius: 'mid' } }],
});
const REC = (over = {}) => ({ sourceId: 'lamp', coord: { bearing: 'forward-left', radius: 'near' }, frame: { inFrame: true, region: 'upper-centre', share: 'small' }, reason: 'between the two speakers, a practical in the top of the frame', ...over });

test('x187: only an on, height-only, non-directional source needs the director', () => {
  assert.deepEqual(needsPlacement(PORTRAIT()).map((s) => s.id), ['lamp']);
  assert.deepEqual(normalizePlacements(undefined, { sources: [PORTRAIT().sources[1]] }), []);
});

test('x187: a missing or broken record makes the director answer again', () => {
  assert.throws(() => normalizePlacements([], PORTRAIT()), ShotMapError);
  assert.throws(() => normalizePlacements([REC({ coord: { bearing: 'forward-left' } })], PORTRAIT()), ShotMapError, 'no radius');
  assert.throws(() => normalizePlacements([REC({ coord: { bearing: 'up-there', radius: 'near' } })], PORTRAIT()), ShotMapError, 'unknown bearing');
  assert.throws(() => normalizePlacements([REC({ coord: { bearing: 'axis-left', radius: 'infinite' } })], PORTRAIT()), ShotMapError, 'a room lamp is not infinitely far');
  assert.throws(() => normalizePlacements([REC({ frame: { inFrame: true, region: 'top-right', share: 'small' } })], PORTRAIT()), ShotMapError, 'unknown region');
  assert.throws(() => normalizePlacements([REC({ frame: { inFrame: true } })], PORTRAIT()), ShotMapError, 'no region');
});

test('x187: a valid record is the director\'s, never the author\'s', () => {
  const [p] = normalizePlacements([REC()], PORTRAIT());
  assert.equal(p.id, 'PL1'); assert.equal(p.owner, 'B'); assert.equal(p.provenance, 'director-decision');
  assert.deepEqual(p.coord, { bearing: 'forward-left', radius: 'near', elevation: 'high' });
  assert.deepEqual(p.frame, { inFrame: true, region: 'upper-centre' }, 'no size: nothing uses it (x191)');
  const [o] = normalizePlacements([REC({ frame: { inFrame: false, region: 'upper-left', share: 'small' } })], PORTRAIT());
  assert.deepEqual(o.frame, { inFrame: false, region: null }, 'outside the frame keeps no region');
  const [c] = normalizePlacements([REC({ coord: { bearing: 'centre', radius: 'far' } })], PORTRAIT());
  assert.equal(c.coord.radius, null, 'centre has no radius');
});

test('x187: placements reach the analysis and a geometry copy; the portrait itself is unchanged', () => {
  const portrait = PORTRAIT();
  const before = JSON.stringify(portrait);
  const pls = normalizePlacements([REC()], portrait);
  const an = {
    scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: { elevation: 'high' } }], entities: [{ id: 'fixture', sceneCoord: { elevation: 'high' } }, { id: 'her', kind: 'person', sceneCoord: {} }] },
    shot: { camera: { lookAtEntityId: 'her' }, entities: [{ entityId: 'fixture', frameState: 'offFrame', presence: 'allowed' }] },
  };
  applyPlacements(an, pls);
  assert.deepEqual(an.scene.emitters[0].sceneCoord, { bearing: 'forward-left', radius: 'near', elevation: 'high' });
  assert.equal(an.scene.emitters[0].placementId, 'PL1');
  assert.equal(an.shot.entities[0].frameState, 'visible'); assert.equal(an.shot.entities[0].screenRegion, 'upper-centre');
  assert.equal(an.scene.entities[1].sceneCoord.bearing, 'centre'); assert.equal(an.scene.entities[1].stagedBy, 'director');
  const g = geometryPortrait(portrait, pls);
  assert.equal(g.sources[0].positionEvidence, 'director'); assert.equal(g.sources[0].sceneCoord.bearing, 'forward-left');
  assert.equal(g.objects[0].sceneCoord.radius, 'near');
  assert.equal(JSON.stringify(portrait), before, 'the portrait (and its fingerprint) stays as it was');
  // Outside the frame: the fixture goes off frame; a forbidden fixture is never brought in.
  const an2 = JSON.parse(JSON.stringify({ ...an, shot: { camera: { lookAtEntityId: 'her' }, entities: [{ entityId: 'fixture', frameState: 'visible', presence: 'forbidden' }] } }));
  applyPlacements(an2, pls);
  assert.equal(an2.shot.entities[0].frameState, 'visible', 'a forbidden record is not rewritten');
  const an3 = JSON.parse(JSON.stringify(an)); an3.shot.entities[0].frameState = 'visible';
  applyPlacements(an3, normalizePlacements([REC({ frame: { inFrame: false } })], portrait));
  assert.equal(an3.shot.entities[0].frameState, 'offFrame');
});

test('x187: the light book identity includes the placements', () => {
  const b = { schema: 'astra-light/1', atlas: 'light-atlas/1', paths: [], claims: [] };
  const pl = normalizePlacements([REC()], PORTRAIT());
  assert.notEqual(lightBookFingerprint({ ...b, placements: pl }), lightBookFingerprint({ ...b, placements: [{ ...pl[0], frame: { inFrame: false, region: null, share: null } }] }));
  assert.notEqual(lightBookFingerprint({ ...b, placements: pl }), lightBookFingerprint(b));
});

test('x187: toneOf names the colour of the source, never warm for a cool one', () => {
  assert.equal(toneOf('warm tungsten'), 'warm'); assert.equal(toneOf('amber'), 'warm');
  assert.equal(toneOf('cool blue'), 'cool'); assert.equal(toneOf('moonlight'), 'cool');
  assert.equal(toneOf('red'), 'red'); assert.equal(toneOf(''), null); assert.equal(toneOf('unknown'), null);
});

// A neutral night interior; the place word and the kinds come from the analysis, nothing is about a particular room.
const NIGHT = (emitters) => ({
  scene: {
    environment: { placeType: 'room', timeOfDay: 'night', insideOutside: 'interior' },
    entities: [{ id: 'her', name: 'woman', kind: 'person' }, { id: 'f1', name: 'lamp', kind: 'object', source: 'user-text' }, { id: 'f2', name: 'lamp', kind: 'object', source: 'user-text' }, { id: 'w', name: 'window', kind: 'object', refTag: '@image2' }],
    emitters,
  },
});
const V = { focus: { target: 'woman', mode: 'shallow' }, visibleEmitters: [] };
const L = (id, entityId, colour, frame, kind = 'lamp') => ({ id, entityId, kind, state: 'on', source: 'user-text', colour, frame, ...(frame ? { placementId: 'PL1' } : {}) });

test('x187: one placed lamp in the frame — count, place and its own colour', () => {
  const p = lightPlan(V, NIGHT([L('a', 'f1', 'warm', { inFrame: true, region: 'upper-centre', share: 'small' })]));
  assert.equal(p.guard, "Only the room's single lamp, fully inside the frame at the top centre, may glow in the frame; no other light source is visible in the frame.");
  assert.match(p.background, /a faint warm patch/);
  assert.match(p.grade, /the single lamp keeps its warm colour through a soft highlight roll-off\.$/);
});

test('x187: one placed lamp outside the frame — no lamp drawn, no lamp colour in the grade', () => {
  const p = lightPlan(V, NIGHT([L('a', 'f1', 'warm', { inFrame: false, region: null, share: null })]));
  assert.equal(p.guard, "The room's single lamp stays outside the frame; no light source is visible in the frame.");
  assert.match(p.grade, /the brightest parts roll off softly\.$/);
  assert.doesNotMatch(p.grade, /lamp/);
});

test('x187: one lamp nobody placed keeps the count only; a cool one is never called warm', () => {
  const p = lightPlan(V, NIGHT([L('a', 'f1', 'cool white')]));
  assert.equal(p.guard, "Only the room's single lamp may glow in the frame; no other light source is visible in the frame.");
  assert.match(p.background, /a faint cool patch/);
  assert.doesNotMatch(`${p.background} ${p.grade}`, /warm/);
  const q = lightPlan(V, NIGHT([L('a', 'f1', '')]));
  assert.match(q.background, /from a faint patch behind/, 'unknown colour: no colour word');
  assert.match(q.grade, /keeps its own colour through/);
});

test('x187: two lamps keep the 12.59 wording with their count; two colours are both said', () => {
  const p = lightPlan(V, NIGHT([L('a', 'f1', 'warm'), L('b', 'f2', 'warm')]));
  assert.equal(p.guard, "Only the room's two lamps may glow in the frame; no other light source is visible in the frame.");
  assert.match(p.grade, /the lamps keep their warm colour/);
  const q = lightPlan(V, NIGHT([L('a', 'f1', 'warm'), { id: 'w1', entityId: 'w', kind: 'window', state: 'on', source: 'reference-observation', colour: 'cool' }]));
  assert.match(q.background, /faint warm and cool patches/);
  assert.match(q.grade, /keep their warm and cool colours/);
});

test('x188: a known tone is never lent to a source of unknown colour', () => {
  const p = lightPlan(V, NIGHT([L('a', 'f1', 'warm'), L('b', 'f2', '')]));
  assert.doesNotMatch(`${p.background} ${p.grade}`, /warm/);
  assert.match(p.background, /a faint patch/); assert.match(p.grade, /keep their own colours/);
});

test('x188: the template follows what the shot map finally shows, not the wish', () => {
  const an = NIGHT([L('a', 'f1', 'warm', { inFrame: true, region: 'upper-left', share: 'small' })]);
  assert.match(lightPlan(V, an, { frameOf: () => ({ state: 'offFrame', region: null }) }).guard, /stays outside the frame/, 'behind the camera or forbidden');
  const out = NIGHT([L('a', 'f1', 'warm', { inFrame: false, region: null, share: null })]);
  assert.match(lightPlan(V, out, { frameOf: () => ({ state: 'visible', region: null }) }).guard, /^Only the room's single lamp may glow/, 'required by the author: in, with no invented place');
  assert.match(lightPlan(V, an, { frameOf: () => ({ state: 'visible', region: 'upper-right' }) }).guard, /at the upper right/);
  assert.match(lightPlan(V, an, { frameOf: () => ({ state: 'visible', region: null }) }).guard, /^Only the room's single lamp may glow/, 'no resolved region: no wished region words (x189)');
});

test('x188: strict records — one per source, inFrame a boolean, result-only never in frame, uncertain needs none', () => {
  assert.throws(() => normalizePlacements([REC(), REC({ coord: { bearing: 'axis-right', radius: 'near' } })], PORTRAIT()), ShotMapError, 'two records');
  assert.throws(() => normalizePlacements([REC({ frame: { region: 'upper-left', share: 'small' } })], PORTRAIT()), ShotMapError, 'no inFrame');
  assert.throws(() => normalizePlacements([REC({ frame: { inFrame: 'yes', region: 'upper-left', share: 'small' } })], PORTRAIT()), ShotMapError);
  const ro = PORTRAIT(); ro.sources[0].renderPolicy = 'result-only';
  assert.throws(() => normalizePlacements([REC()], ro), ShotMapError);
  assert.equal(normalizePlacements([REC({ frame: { inFrame: false } })], ro).length, 1);
  const un = PORTRAIT(); un.sources[0].state = 'uncertain';
  assert.deepEqual(needsPlacement(un), []);
});

test('x188: the height is the portrait\'s (source, else fixture) for every consumer; a director colour only where none', () => {
  const p = PORTRAIT(); p.sources[0].sceneCoord = {}; p.objects[0].sceneCoord = { elevation: 'low' };
  const [pl] = normalizePlacements([REC({ colour: 'Cold Blue' })], p);
  assert.equal(pl.coord.elevation, 'low'); assert.equal(pl.colour, 'cold blue');
  const an = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }] }, shot: { camera: {}, entities: [] } };
  applyPlacements(an, [pl]);
  assert.equal(an.scene.emitters[0].sceneCoord.elevation, 'low'); assert.equal(an.scene.emitters[0].colour, 'cold blue');
  const g = geometryPortrait(p, [pl]);
  assert.equal(g.sources[0].sceneCoord.elevation, 'low'); assert.equal(g.sources[0].colour, 'cold blue');
  const h = PORTRAIT(); h.objects[0].sceneCoord = { elevation: 'low' };
  const gh = geometryPortrait(h, normalizePlacements([REC()], h));
  assert.equal(gh.sources[0].sceneCoord.elevation, 'high'); assert.equal(gh.objects[0].sceneCoord.elevation, 'high', 'one height for source and fixture (x189)');
  const c = PORTRAIT(); c.sources[0].colour = 'amber';
  assert.equal(normalizePlacements([REC({ colour: 'blue' })], c)[0].colour, null, 'the portrait colour stays');
});

test('x188: the author\'s presence wins over the director\'s frame decision', () => {
  const pls = normalizePlacements([REC({ frame: { inFrame: false } })], PORTRAIT());
  const an = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }] }, shot: { camera: {}, entities: [{ entityId: 'fixture', frameState: 'offFrame', presence: 'required' }] } };
  applyPlacements(an, pls);
  assert.equal(an.shot.entities[0].frameState, 'visible', 'required is in, even against an offFrame record (x189)');
});

test('x188: without a placement the light book identity and the director prompt are as before', async () => {
  const { directorPrompt } = await import('../src/crew-prompts.js');
  const { portraitForDirector } = await import('../src/scene-portrait.js');
  assert.doesNotMatch(directorPrompt({ modelName: 'm' }), /lightPlacements/);
  assert.match(directorPrompt({ modelName: 'm', placement: true }), /"lightPlacements"/);
  const pf = { place: null, objects: [], sources: [{ id: 's', kind: 'lamp', positionEvidence: 'side', colour: 'warm' }], groups: [] };
  assert.equal(portraitForDirector(pf).sources[0].positionEvidence, undefined);
  assert.equal(portraitForDirector(pf, { placement: true }).sources[0].positionEvidence, 'side');
  const b = { schema: 'astra-light/1', atlas: 'light-atlas/1', paths: [], claims: [] };
  assert.equal(lightBookFingerprint({ ...b, placements: [] }), lightBookFingerprint(b));
});

test('x191: several placed sources the shot keeps out are said to stay out; a mix keeps the 12.59 wording', () => {
  const two = NIGHT([L('a', 'f1', 'warm', { inFrame: false, region: null }), L('b', 'f2', 'warm', { inFrame: false, region: null })]);
  const p = lightPlan(V, two, { frameOf: () => ({ state: 'offFrame', region: null }) });
  assert.equal(p.guard, "The room's two lamps stay outside the frame; no light source is visible in the frame.");
  assert.match(p.grade, /the brightest parts roll off softly\.$/);
  const q = lightPlan(V, two, { frameOf: (id) => ({ state: id === 'f1' ? 'visible' : 'offFrame', region: 'upper-left' }) });
  assert.equal(q.guard, "Only the room's two lamps may glow in the frame; no other light source is visible in the frame.");
});

test('x191: an in-frame wish beside or behind the camera is refused; the depth layer follows the place', () => {
  const cam = { bearing: 'axis-back', radius: 'mid' };
  const an = (coord) => ({ scene: { emitters: [], entities: [{ id: 'her', sceneCoord: { bearing: 'centre' } }] }, shot: { camera: { coord: cam, lookAtEntityId: 'her' }, entities: [] } });
  const pl = (coord, inFrame = true) => [{ sourceId: 'lamp', coord, frame: { inFrame, region: inFrame ? 'upper-left' : null } }];
  assert.throws(() => checkPlacementView(an(), pl({ bearing: 'axis-back', radius: 'far' })), ShotMapError, 'behind the camera');
  assert.doesNotThrow(() => checkPlacementView(an(), pl({ bearing: 'axis-back', radius: 'far' }, false)), 'outside is fine anywhere');
  assert.doesNotThrow(() => checkPlacementView(an(), pl({ bearing: 'forward-left', radius: 'near' })));
  assert.equal(depthLayerOf({ bearing: 'axis-forward', radius: 'far' }, cam), 'far');
  assert.equal(depthLayerOf({ bearing: 'axis-forward', radius: 'near' }, cam), 'near');
  assert.equal(depthLayerOf({ bearing: 'back-left', radius: 'near' }, cam), 'foreground');
  assert.equal(depthLayerOf({ bearing: 'axis-forward', radius: 'far' }, null), null, 'unknown camera');
  const a2 = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }, { id: 'her', sceneCoord: { bearing: 'centre' } }] }, shot: { camera: { coord: cam, lookAtEntityId: 'her' }, entities: [{ entityId: 'fixture', depthLayer: 'foreground', depthRangeM: [0.2, 0.5] }] } };
  applyPlacements(a2, normalizePlacements([REC({ coord: { bearing: 'axis-forward', radius: 'far' } })], PORTRAIT()));
  assert.equal(a2.shot.entities[0].depthLayer, 'far'); assert.equal(a2.shot.entities[0].depthRangeM, undefined);
});

test('x192: depth is measured from the framed subject; a camera without its distance leaves the record', () => {
  const cam = { bearing: 'axis-back', radius: 'mid' };
  assert.equal(depthLayerOf({ bearing: 'centre' }, cam, { bearing: 'axis-forward', radius: 'far' }), 'foreground', 'between the camera and a subject placed away from the centre');
  assert.equal(depthLayerOf({ bearing: 'axis-forward', radius: 'far' }, { bearing: 'axis-back', radius: null }), null);
  const a = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }, { id: 'her', sceneCoord: { bearing: 'centre' } }] }, shot: { camera: { coord: { bearing: 'axis-back', radius: null }, lookAtEntityId: 'her' }, entities: [{ entityId: 'fixture', depthLayer: 'foreground', depthRangeM: [0.2, 0.5] }] } };
  applyPlacements(a, normalizePlacements([REC({ coord: { bearing: 'axis-forward', radius: 'far' } })], PORTRAIT()));
  assert.equal(a.shot.entities[0].depthLayer, 'foreground'); assert.deepEqual(a.shot.entities[0].depthRangeM, [0.2, 0.5]);
  assert.doesNotThrow(() => checkPlacementView(a, [{ sourceId: 'lamp', coord: { bearing: 'axis-back', radius: 'far' }, frame: { inFrame: true, region: 'upper-left' } }]), 'unknown camera distance: no refusal');
});

test('x193: the framed subject is found by the resolver\'s own rule (focus record when no camera target)', () => {
  const cam = { bearing: 'axis-back', radius: 'mid' };
  const a = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }, { id: 'her', sceneCoord: { bearing: 'axis-forward', radius: 'far' } }] }, shot: { camera: { coord: cam }, entities: [{ entityId: 'her', depthLayer: 'focus' }, { entityId: 'fixture', depthLayer: 'far' }] } };
  applyPlacements(a, normalizePlacements([REC({ coord: { bearing: 'centre', radius: null } })], PORTRAIT()));
  assert.equal(a.shot.entities[1].depthLayer, 'foreground');
});

test('x194: with a placement the camera target is the framed subject for every reader; a framed fixture keeps its focus', () => {
  const cam = { bearing: 'axis-back', radius: 'mid' };
  const a = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }, { id: 'her', sceneCoord: { bearing: 'axis-forward', radius: 'far' } }] }, shot: { camera: { coord: cam }, entities: [{ entityId: 'her', depthLayer: 'focus' }, { entityId: 'fixture', depthLayer: 'far' }] } };
  applyPlacements(a, normalizePlacements([REC()], PORTRAIT()));
  assert.equal(a.shot.camera.lookAtEntityId, 'her');
  const b = { scene: { emitters: [{ id: 'lamp', entityId: 'fixture', sceneCoord: {} }], entities: [{ id: 'fixture', sceneCoord: {} }] }, shot: { camera: { coord: cam }, entities: [{ entityId: 'fixture', depthLayer: 'focus' }] } };
  applyPlacements(b, normalizePlacements([REC()], PORTRAIT()));
  assert.equal(b.shot.entities[0].depthLayer, 'focus');
});

test('x195: a source with no object (the sun, the sky) is never placed as a local fixture', () => {
  const p = PORTRAIT(); p.sources.push({ id: 'sun2', kind: 'sun', coordMode: 'position', positionEvidence: 'height-only', sceneCoord: { elevation: 'sky' }, state: 'on' });
  assert.deepEqual(needsPlacement(p).map((s) => s.id), ['lamp']);
});

test('x196: the director is told exactly which sources to place', async () => {
  const { portraitForDirector } = await import('../src/scene-portrait.js');
  const p = PORTRAIT(); p.sources.push({ id: 'moon', kind: 'moon', coordMode: 'position', positionEvidence: 'height-only', sceneCoord: { elevation: 'sky' }, state: 'on' });
  p.groups = []; p.place = null; p.objects = p.objects.map((o) => ({ ...o, name: o.kind }));
  const ids = new Set(needsPlacement(p).map((s) => s.id));
  const v = portraitForDirector(p, { placement: true, placeIds: ids });
  assert.deepEqual(v.sources.filter((s) => s.needsPlacement).map((s) => s.id), ['lamp']);
  const { directorPrompt } = await import('../src/crew-prompts.js');
  assert.match(directorPrompt({ modelName: 'm', placement: true }), /marked needsPlacement true \(and for no other source\)/);
});

test('x197: the retry message names the same sources as the instruction', () => {
  assert.throws(() => normalizePlacements([], PORTRAIT()), /every source marked needsPlacement true, and for no other source/);
});

test('x198: a lamp placed at the centre has a known distance; the rule leads the retry text; the contract records the director as the placer', async () => {
  const { sourceCoordOf, distanceToSubject } = await import('../src/astra-light.js');
  const pls = normalizePlacements([REC({ coord: { bearing: 'centre' } })], PORTRAIT());
  const g = geometryPortrait(PORTRAIT(), pls);
  const c = sourceCoordOf(g.sources[0], g);
  assert.ok(c, 'centre is a complete place');
  assert.ok(distanceToSubject(g.sources[0], { bearing: 'centre' }, c), 'its overhead distance is computable');
  try { normalizePlacements([], PORTRAIT()); } catch (e) { assert.match(e.message.slice(0, 160), /every source marked needsPlacement true, and for no other source/); }
});

test('x199: the director is told what "centre" means when the subject has a place of its own', async () => {
  const { directorPrompt } = await import('../src/crew-prompts.js');
  assert.match(directorPrompt({ modelName: 'm', placement: true }), /"centre" is the centre of that basis, not the subject when the subject has a place of its own/);
});
