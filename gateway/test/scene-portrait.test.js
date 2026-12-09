import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePortrait, applyPortrait, checkCoverage, internalTokens, sourceTopologySignature, portraitFingerprint } from '../src/scene-portrait.js';
import { PORTRAIT } from './crew-fixtures.js';

const TYPED = 'Evening café from @image2: the woman from @image1 in a light linen shirt sips her steaming coffee. Ещё кофе?';
const TAGS = [{ tag: 'image1' }, { tag: 'image2' }];
const norm = (raw, typed = TYPED) => normalizePortrait(raw, { typed, tags: TAGS });
const shuffle = (a) => [...a].reverse();

test('durable ids: the same evidence gives the same ids whatever the model\'s order or local ids', () => {
  const a = norm(PORTRAIT());
  const raw = PORTRAIT();
  raw.objects = shuffle(raw.objects); raw.sources = shuffle(raw.sources);
  const b = norm(raw);
  assert.deepEqual(a.sources.map((s) => s.id).sort(), b.sources.map((s) => s.id).sort());
  assert.equal(a.fingerprint, b.fingerprint);
  // Other local ids, same evidence.
  const r2 = JSON.parse(JSON.stringify(PORTRAIT()).replace(/"lamp"/g, '"s9"').replace(/"pendant"/g, '"o7"'));
  const c = norm(r2);
  assert.deepEqual(a.sources.map((s) => s.id).sort(), c.sources.map((s) => s.id).sort());
  assert.ok(a.sources.every((s) => /^light:[a-f0-9]{16}$/.test(s.id)));
  assert.ok(a.objects.every((o) => /^(?:object|subject):[a-f0-9]{16}$/.test(o.id)));
});

test('switching a source off keeps its id but changes the fingerprint; two same-kind lamps get distinct ids left to right', () => {
  const a = norm(PORTRAIT());
  const raw = PORTRAIT(); raw.sources[0].state = 'off'; raw.sources[0].seenIn[0].observedState = 'off';
  const b = norm(raw);
  assert.equal(a.sources[0].id, b.sources[0].id);
  assert.notEqual(a.fingerprint, b.fingerprint);
  const two = PORTRAIT();
  two.objects.push({ localId: 'pendant2', kind: 'light-fixture', name: 'the pendant lamp', evidence: 'reference', refTag: '@image2', refBox: [0.85, 0.05, 0.95, 0.2] });
  two.sources.push({ ...two.sources[0], localId: 'lamp2', objectLocalId: 'pendant2', seenIn: [{ tag: '@image2', refBox: [0.85, 0.05, 0.95, 0.2], observedState: 'on' }] });
  two.groups = [{ localId: 'g1', members: ['lamp', 'lamp2'] }];
  const p = norm(two);
  const ids = p.sources.filter((s) => s.kind === 'pendant lamp').map((s) => s.id);
  assert.equal(new Set(ids).size, 2);
  assert.equal(p.groups.length, 1);
  assert.deepEqual(p.groups[0].memberIds, [...ids].sort(), 'a group keeps both members');
  const swapped = JSON.parse(JSON.stringify(two)); swapped.groups[0].members.reverse(); swapped.sources = shuffle(swapped.sources);
  assert.equal(norm(swapped).groups[0].id, p.groups[0].id);
});

test('evidence rules: author needs an exact quote; a reference state needs a sighting; an inference stays uncertain and result-only; collisions fail', () => {
  const bad = PORTRAIT(); bad.objects[0].authorQuote = 'the lady';
  assert.throws(() => norm(bad), /not copied exactly/);
  const noSight = PORTRAIT(); noSight.sources[0].seenIn = [];
  assert.throws(() => norm(noSight), /no reference sighting/);
  const noTag = PORTRAIT(); noTag.objects[1].refTag = '@image9';
  assert.throws(() => norm(noTag), /without a valid reference tag/);
  const inf = PORTRAIT(); inf.sources.push({ localId: 'sky', kind: 'sky', coordMode: 'incoming-direction', sceneCoord: { bearing: 'axis-left', elevation: 'sky' }, state: 'on', stateEvidence: 'inferred', objectLocalId: 'window', seenIn: [{ tag: '@image2', refBox: [0, 0, 0.1, 0.1], observedState: 'on' }] });
  const p = norm(inf);
  const sky = p.sources.find((s) => s.kind === 'sky');
  assert.deepEqual([sky.state, sky.stateAuthority, sky.renderPolicy, sky.objectId, sky.seenIn.length], ['uncertain', 'inferred-uncertain', 'result-only', null, 0]);
  const dup = PORTRAIT(); dup.sources.push({ ...dup.sources[0], localId: 'lampx' });
  assert.equal(norm(dup).sources.length, 2, 'a repeated record of the same source is kept once');
  assert.ok(norm(dup).uncertainties.some((u) => /kept once/.test(u)));
  const dang = PORTRAIT(); dang.sources[0].objectLocalId = 'nope';
  assert.throws(() => norm(dang), /unknown object/);
});

test('applyPortrait: the director\'s emitters are exactly the portrait\'s; its own non-light entities stay; inferred sources have no fixture', () => {
  const inf = PORTRAIT(); inf.sources.push({ localId: 'sky', kind: 'sky', coordMode: 'incoming-direction', sceneCoord: { bearing: 'axis-left', elevation: 'sky' }, state: 'on', stateEvidence: 'inferred' });
  const p = norm(inf);
  const raw = { scene: { entities: [{ id: 'cup', kind: 'prop', names: ['the cup'] }, { id: 'lampy', kind: 'light-fixture', names: ['a lamp'] }], emitters: [{ id: 'extra', kind: 'candle', state: 'on' }] } };
  applyPortrait(raw, p);
  assert.deepEqual(raw.scene.emitters.map((e) => e.id).sort(), p.sources.map((s) => s.id).sort(), 'no extra source from the director');
  assert.ok(raw.scene.entities.some((e) => e.id === 'cup'));
  assert.ok(!raw.scene.entities.some((e) => e.id === 'lampy'), 'the director cannot add its own light fixture');
  assert.equal(raw.scene.emitters.find((e) => e.kind === 'sky').entityId, null);
  assert.equal(raw.scene.emitters.find((e) => e.kind === 'sky').source, 'astra-inference');
});

test('checkCoverage: every source accounted once; on → a contribution or a reason; off → nothing; ids must be the portrait\'s', () => {
  const p = norm(PORTRAIT());
  const [lamp, win] = p.sources.map((s) => s.id);
  const ok = checkCoverage({ contributions: [{ emitterId: lamp }], sourceCoverage: [{ emitterId: lamp }, { emitterId: win, noReachReason: 'outside the shot' }] }, { contributions: [{ emitterId: lamp }] }, p);
  assert.deepEqual(ok, { [lamp]: null, [win]: 'outside the shot' });
  assert.throws(() => checkCoverage({ contributions: [], sourceCoverage: [{ emitterId: lamp }, { emitterId: win }] }, { contributions: [] }, p), /give it a contribution or a specific noReachReason/);
  assert.throws(() => checkCoverage({ contributions: [], sourceCoverage: [{ emitterId: lamp, noReachReason: 'x' }] }, { contributions: [] }, p), /missing/);
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: 'lamp' }], sourceCoverage: [] }, { contributions: [] }, p), /not a source id/);
  const off = PORTRAIT(); off.sources[0].state = 'off'; off.sources[0].seenIn[0].observedState = 'off';
  const po = norm(off);
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: po.sources[0].id }], sourceCoverage: po.sources.map((s) => ({ emitterId: s.id, noReachReason: 'r' })) }, { contributions: [{ emitterId: po.sources[0].id }] }, po), /is off but lights something/);
});

test('internal tokens: durable ids and digit local keys, never ordinary words; topology ignores names', () => {
  const p = norm(PORTRAIT());
  const t = internalTokens(p);
  assert.ok(t.every((x) => !/^(?:lamp|win|woman|table)$/.test(x)), 'word-like local ids are not tokens');
  assert.ok(p.sources.every((s) => t.includes(s.id)));
  const renamed = PORTRAIT(); renamed.objects[3].name = 'the hanging light';
  assert.equal(sourceTopologySignature(norm(renamed)), sourceTopologySignature(p));
  assert.equal(portraitFingerprint(p), p.fingerprint);
});

test('x136: a free rename keeps ids; a picture state must match a sighting; an uncertain source is never an emitter; leaks of any id form are found', async () => {
  const { internalLeak } = await import('../src/scene-portrait.js');
  const a = norm(PORTRAIT());
  const r = PORTRAIT(); r.sources[0].kind = 'hanging light'; r.objects[3].name = 'the hanging light';
  assert.deepEqual(norm(r).sources.map((s) => s.id).sort(), a.sources.map((s) => s.id).sort());
  const c = PORTRAIT(); c.sources[0].state = 'off';
  assert.throws(() => norm(c), /no sighting shows it off/);
  const au = PORTRAIT(); au.sources[1] = { ...au.sources[1], state: 'off', stateEvidence: 'author', authorQuote: 'the woman' };
  assert.equal(norm(au).sources.find((s) => s.kind === 'window').state, 'off', 'the author can switch a seen source off');
  const inf = PORTRAIT(); inf.sources.push({ localId: 'sky1', kind: 'sky', coordMode: 'incoming-direction', sceneCoord: { bearing: 'axis-left', elevation: 'sky' }, state: 'uncertain', stateEvidence: 'reference', seenIn: [{ tag: '@image2', observedState: 'on' }] });
  const p = norm(inf);
  const sky = p.sources.find((s) => s.kind === 'sky');
  assert.equal(sky.stateAuthority, 'inferred-uncertain');
  const cov = p.sources.map((s) => ({ emitterId: s.id, noReachReason: 'r' }));
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: sky.id }], sourceCoverage: cov }, { contributions: [{ emitterId: sky.id }] }, p), /may only motivate/);
  assert.equal(internalLeak('warm light from contribution:c1', null), 'contribution:c1');
  assert.equal(internalLeak('soft light: warm and low', null), null);
  assert.equal(internalLeak(`glow of ${a.sources[0].id}`, a), a.sources[0].id);
});
