// Director placement of unplaced sources and the night template's count, frame place and colour (Denis 10.12, Codex x187).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsPlacement, normalizePlacements, applyPlacements, geometryPortrait, depthLayerOf, checkPlacementView } from '../src/light-placement.js';
import { lightPlan, placedLight, glowManifest, toneOf } from '../src/crew.js';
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
// The director's record (Denis 10.12): place, family when unknown, look against the head, height, hidden or visible. A
// test may still write the old frame shape; it becomes the visibility.
const REC = (over = {}) => {
  const { frame, ...o } = over;
  const visibility = frame ? (frame.inFrame === true ? { mode: 'visible', region: frame.region } : frame.inFrame === false ? { mode: 'hidden' } : { mode: frame.inFrame, region: frame.region }) : { mode: 'visible', region: 'upper-centre' };
  return { sourceId: 'lamp', coord: { bearing: 'forward-left', radius: 'near' }, visibility, family: 'shielded-downward-emitter', ...(visibility.mode === 'visible' ? { frameShare: 'small' } : {}), heightVsHead: 'head-plus-near', reason: 'between the two speakers, a practical in the top of the frame', ...o };
};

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

// A neutral night interior; the kinds come from the analysis, nothing is about a particular room.
const NIGHT = (emitters, cam = { bearing: 'axis-back', radius: 'mid' }) => ({
  scene: {
    environment: { placeType: 'room', timeOfDay: 'night', insideOutside: 'interior' },
    entities: [{ id: 'her', name: 'the woman', kind: 'person', sceneCoord: { bearing: 'centre' } }, { id: 'f1', name: 'lamp', kind: 'object', source: 'user-text' }, { id: 'f2', name: 'lamp', kind: 'object', source: 'user-text' }, { id: 'w', name: 'window', kind: 'object', refTag: '@image2' }],
    emitters,
  },
  shot: { camera: { coord: cam, lookAtEntityId: 'her' } },
});
const V = { focus: { target: 'the woman', mode: 'shallow' }, visibleEmitters: [] };
const L = (id, entityId, colour, kind = 'lamp') => ({ id, entityId, kind, state: 'on', source: 'user-text', colour });
const PL = (id, entityId, colour, mode, region = null, extra = {}, coord = { bearing: 'back-left', radius: 'near', elevation: 'overhead' }) => ({ ...L(id, entityId, colour), placementId: 'PL1', sceneCoord: coord, placed: { mode, region, family: 'shielded-downward-emitter', frameShare: 'small', heightVsHead: 'head-plus-near', ...extra } });
// The night plan plus the placed sources' linked sentences (in every shot, Codex x208 #6).
// The director decided a low (dark) frame (Denis 11.12, Codex x217): only then the no-picture dark wording.
// The director selected the Gate 1f library entry (Codex x231): only then the dark wording.
const LP = (an, o = {}) => { const pl = placedLight(V, an, { ...o, manifest: glowManifest(V, an, o) }); return { ...(lightPlan(V, an, { selection: { entryId: 'g1f-contained-key-dark-v1' }, ...o }) || {}), ...(pl ? { linked: pl.sentences, hidden: pl.hidden } : {}) }; };
const DARK = 'Everything behind the woman stays much darker than her face and falls toward near-black at the frame edges.';
const GRADE = 'Deep blacks anchor the frame; only the shadow-side eye and hair edge keep faint detail, the frame edges fall toward black, and the brightest illuminated areas roll off softly.';

test('10.12: a hidden placed lamp is never named — its light comes from beyond the frame edge onto the cheek on its side', () => {
  const p = LP(NIGHT([PL('a', 'f1', 'warm white', 'hidden')]));
  assert.deepEqual(p.linked, ['A warm white pool of light falls from just above the top edge of the frame at screen left onto her screen-left brow and cheek, ending just behind her.']);
  assert.equal(p.background, DARK, 'no "Nothing behind her glows" (Codex x231)');
  assert.equal(p.guard, undefined, 'no guard: the linked sentence says the light');
  assert.equal(p.grade, GRADE);
  assert.deepEqual(p.hidden, [{ kind: 'lamp', name: 'lamp', entityId: 'f1' }]);
  assert.doesNotMatch(`${p.linked} ${p.background} ${p.grade}`, /lamp|room|night/i);
});

test('10.12: a visible placed lamp is described in the frame with its light on the face in the same sentence', () => {
  const p = LP(NIGHT([PL('a', 'f1', 'warm white', 'visible', 'upper-left')]));
  assert.deepEqual(p.linked, ['The single lamp with an opaque shade that opens downward hangs between the camera and the woman, above her eye line, in the upper left of the frame; it is seen whole, its top rim included, with clear space above it, and spans a small part of the frame; its open underside points toward her, and its contained warm white pool of light falls on her screen-left brow and cheek, ending just behind her; no other light source is visible in the frame.']);
  assert.deepEqual(p.hidden, []);
});

test('10.12: the side, the family, the height and the colour come from the decision; a mirrored place mirrors the cheek', () => {
  const p = LP(NIGHT([PL('a', 'f1', '', 'hidden', null, { family: 'compact-bare-emitter', heightVsHead: 'head-plus-mid' }, { bearing: 'back-right', radius: 'near', elevation: 'overhead' })]));
  assert.deepEqual(p.linked, ['Light falls from above the top edge of the frame at screen right onto her screen-right brow and cheek, falling off quickly around her.']);
});

test('10.12: shown lamps (the author\'s or a picture\'s) keep their count and colours with no place word; a cool one is never warm', () => {
  const p = LP(NIGHT([L('a', 'f1', 'warm'), L('b', 'f2', 'warm')]));
  assert.equal(p.guard, 'Only the two lamps may glow in the frame; no other light source is visible in the frame.');
  assert.equal(p.background, DARK, 'shown lamps may glow: no "nothing glows"');
  assert.match(p.grade, /the lamps keep their warm colour through a soft highlight roll-off\.$/);
  const q = LP(NIGHT([L('a', 'f1', 'cool white')]));
  assert.equal(q.guard, 'Only the single lamp may glow in the frame; no other light source is visible in the frame.');
  assert.doesNotMatch(`${q.background} ${q.grade}`, /warm/);
  const r = LP(NIGHT([L('a', 'f1', 'warm'), L('b', 'f2', '')]));
  assert.match(r.grade, /keep their own colours/, 'a known tone is never lent to a source of unknown colour (x188)');
  const w = LP(NIGHT([L('a', 'f1', 'warm'), { id: 'w1', entityId: 'w', kind: 'window', state: 'on', source: 'reference-observation', colour: 'cool' }]));
  assert.match(w.grade, /keep their warm and cool colours/);
});

test('10.12: the mode follows what the shot map finally shows (x188/x189)', () => {
  const an = NIGHT([PL('a', 'f1', 'warm', 'visible', 'upper-left')]);
  assert.match(LP(an, { frameOf: () => ({ state: 'offFrame', region: null }) }).linked[0], /^A warm pool of light falls from/, 'kept out by the resolver or forbidden: hidden');
  const out = NIGHT([PL('a', 'f1', 'warm', 'hidden')]);
  assert.match(LP(out, { frameOf: () => ({ state: 'visible', region: null }) }).linked[0], /in the frame; it is seen whole/, 'required by the author: visible, no invented region');
  assert.match(LP(an, { frameOf: () => ({ state: 'visible', region: 'upper-right' }) }).linked[0], /in the upper right of the frame; it is seen whole/);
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

test('x191/10.12: two placed lamps get a linked sentence each; shown and placed together keep the guard for the shown', () => {
  const p = LP(NIGHT([PL('a', 'f1', 'warm', 'hidden'), PL('b', 'f2', 'warm', 'hidden')]));
  assert.equal(p.linked.length, 2); assert.equal(p.guard, undefined);
  const q = LP(NIGHT([PL('a', 'f1', 'warm', 'hidden'), { id: 'w1', entityId: 'w', kind: 'window', state: 'on', source: 'reference-observation', colour: 'cool' }]));
  assert.equal(q.guard, 'Only the single window may glow in the frame; no other light source is visible in the frame.');
});

test('x191: an in-frame wish beside or behind the camera is refused; the depth layer follows the place', () => {
  const cam = { bearing: 'axis-back', radius: 'mid' };
  const an = (coord) => ({ scene: { emitters: [], entities: [{ id: 'her', sceneCoord: { bearing: 'centre' } }] }, shot: { camera: { coord: cam, lookAtEntityId: 'her' }, entities: [] } });
  const pl = (coord, inFrame = true) => [{ sourceId: 'lamp', coord, frame: { inFrame, region: inFrame ? 'upper-left' : null } }];
  assert.throws(() => checkPlacementView(an(), pl({ bearing: 'axis-back', radius: 'far' })), ShotMapError, 'behind the camera');
  assert.doesNotThrow(() => checkPlacementView(an(), pl({ bearing: 'back-left', radius: 'far' }, false)), 'outside, beside the camera, to one side: fine');
  assert.throws(() => checkPlacementView(an(), pl({ bearing: 'axis-back', radius: 'far' }, false)), /straight in front of the subject/, 'a side is needed (x206 #1)');
  assert.throws(() => checkPlacementView(an(), [{ sourceId: 'lamp', coord: { bearing: 'back-right', radius: 'near' }, frame: { inFrame: true, region: 'upper-left' } }]), /other/, 'seen on the left but lighting from the right (x206 #1)');
  assert.doesNotThrow(() => checkPlacementView(an(), pl({ bearing: 'back-left', radius: 'near' })), 'between the camera and her, to one side');
  assert.throws(() => checkPlacementView(an(), [{ sourceId: 'lamp', coord: { bearing: 'back-left', radius: 'near' }, frame: { inFrame: true, region: 'upper-centre' } }]), /upper centre/, 'a sided key shown in the upper centre (Codex x230 P5)');
  // A shown lamp must stand closer to the camera than her (Codex x224): its sentence says so.
  const vis = (coord) => [{ sourceId: 'lamp', coord, frame: { inFrame: true, region: 'upper-left' }, visibility: { mode: 'visible' } }];
  assert.doesNotThrow(() => checkPlacementView(an(), vis({ bearing: 'back-left', radius: 'near' })), 'shown, between the camera and her');
  assert.throws(() => checkPlacementView(an(), vis({ bearing: 'axis-left', radius: 'near' })), /between the camera and the subject/, 'shown beside her: refused');
  assert.throws(() => checkPlacementView(an(), pl({ bearing: 'forward-left', radius: 'near' }, false)), /behind the subject/, 'never behind the person it lights (Denis 10.12), hidden or not');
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
  assert.throws(() => checkPlacementView(a, [{ sourceId: 'lamp', coord: { bearing: 'axis-back', radius: 'far' }, frame: { inFrame: true, region: 'upper-left' } }]), /needs a bearing and a distance/, 'a placed light needs a placed camera (x208 #2)');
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
  assert.match(directorPrompt({ modelName: 'm', placement: true }), /marked needsPlacement true that is on in this shot by your shotSourceStates \(and for no other source\)/);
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

test('10.12: the author\'s words about seeing the source decide; the director may not contradict them', async () => {
  const { authorVisibility } = await import('../src/light-placement.js');
  const src = PORTRAIT().sources[0];
  assert.equal(authorVisibility('The ceiling lamp is not seen; only its light falls on her.', src), 'hidden');
  assert.equal(authorVisibility('The ceiling lamp hangs in frame above them.', src), 'visible');
  assert.equal(authorVisibility('The ceiling lamp is the only light.', src), null);
  assert.throws(() => normalizePlacements([REC()], PORTRAIT(), { typed: 'The ceiling lamp is out of frame.' }), /visibility is hidden by the author's words/);
  const [p] = normalizePlacements([REC({ frame: { inFrame: false } })], PORTRAIT(), { typed: 'The ceiling lamp is out of frame.' });
  assert.equal(p.visibility.by, 'author');
});

test('10.12: the family is the portrait\'s when known; the director gives one only when unknown or guessed', () => {
  assert.throws(() => normalizePlacements([REC({ family: null })], PORTRAIT()), /family is unknown/);
  const known = PORTRAIT(); known.sources[0].family = 'compact-bare-emitter'; known.sources[0].familyEvidence = 'author';
  assert.throws(() => normalizePlacements([REC()], known), /family is compact-bare-emitter/);
  assert.equal(normalizePlacements([REC({ family: null })], known)[0].family, null);
  const guessed = PORTRAIT(); guessed.sources[0].family = 'translucent-envelope-emitter'; guessed.sources[0].familyEvidence = 'inferred';
  assert.equal(normalizePlacements([REC()], guessed)[0].family, 'shielded-downward-emitter');
  assert.throws(() => normalizePlacements([REC({ frameShare: 'huge' })], PORTRAIT()), /frameShare/);
  assert.throws(() => normalizePlacements([REC({ visibility: { mode: 'hidden', region: 'upper-left' } })], PORTRAIT()), /hidden: give no visibility.region/);
  const g = geometryPortrait(PORTRAIT(), normalizePlacements([REC()], PORTRAIT()));
  assert.equal(g.sources[0].family, 'shielded-downward-emitter'); assert.equal(g.sources[0].familyBy, 'director');
});

test('10.12: D14 — no place or scene word of ours in the night sentences, whatever the place type', () => {
  for (const placeType of ['café', 'street', 'bedroom', 'forest', 'kitchen']) {
    for (const io of ['interior', 'exterior']) {
      const an = NIGHT([L('a', 'f1', 'warm')]); an.scene.environment = { placeType, timeOfDay: 'night', insideOutside: io };
      const p = LP(an);
      const all = `${p.background} ${p.guard || ''} ${p.grade} ${(p.linked || []).join(' ')}`;
      assert.ok(!new RegExp(`${placeType}|\\broom\\b|\\bnight\\b`, 'i').test(all), `${placeType}/${io}: ${all}`);
    }
  }
});

test('10.12: after the clip, the written side and the visible fixture are checked against the measures', async () => {
  const { checkMeasuredLight } = await import('../src/light-result-check.js');
  assert.equal(checkMeasuredLight({ side: 'left' }, { v1: { clip: { brighterSide: 'screen-left' } } }).side.verdict, 'pass');
  assert.equal(checkMeasuredLight({ side: 'left' }, { v1: { clip: { brighterSide: 'screen-right' } } }).side.verdict, 'fail');
  assert.equal(checkMeasuredLight({ side: 'left' }, { v1: { clip: { brighterSide: null } } }).side.verdict, 'fail', 'neutral is a failure when a side was asked');
  assert.equal(checkMeasuredLight({ mode: 'visible', region: 'upper-left' }, { v2: { clip: { tracks: [{ c: [0.2, 0.1] }] } } }).fixture.verdict, 'pass');
  assert.equal(checkMeasuredLight({ mode: 'visible', region: 'upper-left' }, { v2: { clip: { tracks: [{ c: [0.8, 0.7] }] } } }).fixture.verdict, 'fail');
  assert.equal(checkMeasuredLight({ mode: 'visible', region: 'upper-left' }, { v2: { clip: {} } }).fixture.verdict, 'manual-review');
});

test('x206: strict records — no record for another source, family null when known, only fixtures a crew hangs', () => {
  assert.throws(() => normalizePlacements([REC(), { ...REC(), sourceId: 'win' }], PORTRAIT()), /win is not marked needsPlacement/);
  const known = PORTRAIT(); known.sources[0].family = 'shielded-downward-emitter'; known.sources[0].familyEvidence = 'reference';
  assert.throws(() => normalizePlacements([REC()], known), /give family null/, 'even the same family');
  assert.throws(() => normalizePlacements([REC({ family: 'linear-tube-emitter' })], PORTRAIT()), /give one of/);
});

test('x206: every shown kind is in the guard, not only two', () => {
  const an = NIGHT([L('a', 'f1', 'warm'), { id: 'w1', entityId: 'w', kind: 'window', state: 'on', source: 'reference-observation', colour: 'warm' }, { id: 's1', entityId: 'f2', kind: 'screen', state: 'on', source: 'user-text', colour: 'warm' }]);
  assert.equal(LP(an).guard, 'Only the lamp, window and screen may glow in the frame; no other light source is visible in the frame.');
});

test('x207: author visibility per source; no side without a direction; identical lights refused; a known family is used', async () => {
  const { authorVisibility } = await import('../src/light-placement.js');
  const red = { kind: 'red lamp' }; const blue = { kind: 'blue lamp' };
  const t = 'The red lamp is visible; the blue lamp is out of frame.';
  assert.equal(authorVisibility(t, red, { others: [blue] }), 'visible');
  assert.equal(authorVisibility(t, blue, { others: [red] }), 'hidden');
  assert.equal(authorVisibility('The lamp is out of frame.', red, { others: [blue] }), null, 'a shared head noun names neither');
  const cam = { bearing: 'axis-back', radius: 'mid' };
  const an = { scene: { emitters: [], entities: [{ id: 'her', sceneCoord: { bearing: 'centre' } }] }, shot: { camera: { coord: cam, lookAtEntityId: 'her' }, entities: [] } };
  assert.throws(() => checkPlacementView(an, [{ sourceId: 'lamp', coord: { bearing: 'centre', radius: null }, frame: { inFrame: false } }]), /straight in front/);
  const two = [{ sourceId: 'a', coord: { bearing: 'back-left', radius: 'near' }, frame: { inFrame: false }, visibility: { mode: 'hidden' }, heightVsHead: 'head-plus-near', frameShare: 'small', fixtureFamily: 'compact-bare-emitter' }, { sourceId: 'b', coord: { bearing: 'back-left', radius: 'mid' }, frame: { inFrame: false }, visibility: { mode: 'hidden' }, heightVsHead: 'head-plus-near', frameShare: 'small', fixtureFamily: 'compact-bare-emitter' }];
  assert.throws(() => checkPlacementView(an, two), /would read as the same light/);
  const known = PORTRAIT(); known.sources[0].family = 'compact-bare-emitter'; known.sources[0].familyEvidence = 'author';
  const [pl] = normalizePlacements([REC({ family: null })], known);
  assert.equal(pl.fixtureFamily, 'compact-bare-emitter');
  const em = { id: 'lamp', entityId: 'fixture', sceneCoord: {} };
  applyPlacements({ scene: { emitters: [em], entities: [{ id: 'fixture', sceneCoord: {} }] }, shot: { camera: {}, entities: [] } }, [pl]);
  assert.equal(em.placed.family, 'compact-bare-emitter', 'the wording uses the known family (x207 #4)');
});

test('x208: clauses split at "while"; a day shot gets its linked sentence too; hidden twins of different sizes are one light', () => {
  const day = NIGHT([PL('a', 'f1', 'warm white', 'hidden')]); day.scene.environment.timeOfDay = 'day';
  assert.equal(lightPlan(V, day), null, 'no night plan by day');
  assert.deepEqual(placedLight(V, day).sentences, ['A warm white pool of light falls from just above the top edge of the frame at screen left onto her screen-left brow and cheek, ending just behind her.']);
  const cam = { bearing: 'axis-back', radius: 'mid' };
  const an = { scene: { emitters: [], entities: [{ id: 'her', sceneCoord: { bearing: 'centre' } }] }, shot: { camera: { coord: cam, lookAtEntityId: 'her' }, entities: [] } };
  const h = (id, frameShare) => ({ sourceId: id, coord: { bearing: 'back-left', radius: id === 'a' ? 'near' : 'mid' }, frame: { inFrame: false }, visibility: { mode: 'hidden' }, heightVsHead: 'head-plus-near', frameShare, fixtureFamily: 'shielded-downward-emitter' });
  assert.throws(() => checkPlacementView(an, [h('a', 'sub-head'), h('b', 'multi-head')]), /would read as the same light/);
});

test('x209: a thing that is not a person gets its own side, never a cheek; a family with no evidence is a guess', () => {
  const an = NIGHT([PL('a', 'f1', 'warm white', 'hidden')]);
  an.scene.entities[0] = { id: 'her', name: 'the perfume bottle', kind: 'product', sceneCoord: { bearing: 'centre' } };
  const vb = { focus: { target: 'the perfume bottle', mode: 'shallow' }, visibleEmitters: [] };
  assert.deepEqual(placedLight(vb, an).sentences, ['A warm white pool of light falls from just above the top edge of the frame at screen left onto the screen-left side of the perfume bottle, ending just behind the perfume bottle.']);
  const vis = NIGHT([PL('a', 'f1', 'warm white', 'visible', 'upper-left')]); vis.scene.entities[0] = an.scene.entities[0];
  assert.doesNotMatch(placedLight(vb, vis).sentences[0], /head|cheek|brow/);
  const guess = PORTRAIT(); guess.sources[0].family = 'translucent-envelope-emitter'; guess.sources[0].familyEvidence = null;
  assert.equal(normalizePlacements([REC()], guess)[0].family, 'shielded-downward-emitter', 'no evidence: the director may choose');
});

test('x211 → x231: a visible placed lamp says the other glowing sources in its own sentence; the guard does not name it again', () => {
  const an = NIGHT([PL('a', 'f1', 'warm', 'visible', 'upper-left'), { id: 'w1', entityId: 'w', kind: 'window', state: 'on', source: 'reference-observation', colour: 'cool' }]);
  assert.equal(LP(an).guard, undefined);
  assert.match(LP(an).linked[0], /; besides it, only the single window may glow in the frame, and no other light source is visible in the frame\.$/);
  assert.equal(LP(NIGHT([PL('a', 'f1', 'warm', 'visible', 'upper-left')])).guard, undefined);
  assert.match(LP(NIGHT([PL('a', 'f1', 'warm', 'visible', 'upper-left')])).linked[0], /; no other light source is visible in the frame\.$/);
  assert.equal(LP(NIGHT([PL('a', 'f1', 'warm', 'hidden')])).guard, undefined, 'a hidden one is never named');
});

test('x212: only a fixture a crew hangs is placed — never a window, screen, sign or fire', () => {
  const p = PORTRAIT();
  p.sources.push({ id: 'win2', kind: 'window', objectId: 'w2', positionEvidence: 'height-only', sceneCoord: { elevation: 'level' }, state: 'on' });
  p.sources.push({ id: 'tv', kind: 'television screen', objectId: 'tv', positionEvidence: 'height-only', sceneCoord: { elevation: 'level' }, state: 'on' });
  p.sources.push({ id: 'cl', kind: 'ceiling light', objectId: 'cl', positionEvidence: 'height-only', sceneCoord: { elevation: 'overhead' }, state: 'on' });
  p.sources.push({ id: 'sign', kind: 'neon sign', objectId: 'sg', positionEvidence: 'height-only', sceneCoord: { elevation: 'high' }, state: 'on', family: 'gas-discharge-line', familyEvidence: 'author' });
  assert.deepEqual(needsPlacement(p).map((x) => x.id), ['lamp', 'cl']);
});

test('x213: words about its light never decide whether the fixture is seen', async () => {
  const { authorVisibility } = await import('../src/light-placement.js');
  const k = { kind: 'ceiling lamp' };
  assert.equal(authorVisibility("The ceiling lamp's light is visible on her face.", k), null);
  assert.equal(authorVisibility('Light from the ceiling lamp is visible on her cheek.', k), null);
  assert.equal(authorVisibility('The ceiling lamp’s light is visible on her face.', k), null, 'a typographic apostrophe too (x214)');
  assert.equal(authorVisibility('The ceiling lamp is visible above them.', k), 'visible');
});
