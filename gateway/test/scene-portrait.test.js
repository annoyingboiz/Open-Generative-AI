import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthorAmbiguity, normalizePortrait, applyPortrait, checkCoverage, internalTokens, sourceTopologySignature, portraitFingerprint } from '../src/scene-portrait.js';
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
  assert.throws(() => checkCoverage({ contributions: [], sourceCoverage: [{ emitterId: lamp, noReachReason: 'its light does not reach this shot' }] }, { contributions: [] }, p), /missing/);
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: 'lamp' }], sourceCoverage: [] }, { contributions: [] }, p), /not a source id/);
  const off = PORTRAIT(); off.sources[0].state = 'off'; off.sources[0].seenIn[0].observedState = 'off';
  const po = norm(off);
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: po.sources[0].id }], sourceCoverage: po.sources.map((s) => ({ emitterId: s.id, noReachReason: 'its light does not reach this shot' })) }, { contributions: [{ emitterId: po.sources[0].id }] }, po), /is off but lights something/);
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
  // An author claim names its own thing: "the woman" never switches the window off (Codex x143).
  const au = PORTRAIT(); au.sources[1] = { ...au.sources[1], state: 'off', stateEvidence: 'author', authorQuote: 'the woman' };
  assert.throws(() => norm(au), /does not name it/);
  const au2 = PORTRAIT(); au2.sources[1] = { ...au2.sources[1], state: 'off', stateEvidence: 'author', authorQuote: 'the window is dark' };
  assert.equal(norm(au2, `${TYPED} Behind her the window is dark.`).sources.find((s) => s.kind === 'window').state, 'off', 'the author can switch a seen source off');
  const au3 = PORTRAIT(); au3.sources[1] = { ...au3.sources[1], state: 'off', stateEvidence: 'author', authorQuote: 'окно тёмное' };
  assert.equal(norm(au3, `${TYPED} За ней окно тёмное.`).sources.find((s) => s.kind === 'window').state, 'off', 'Russian names a source by its alias');
  const inf = PORTRAIT(); inf.sources.push({ localId: 'sky1', kind: 'sky', coordMode: 'incoming-direction', sceneCoord: { bearing: 'axis-left', elevation: 'sky' }, state: 'uncertain', stateEvidence: 'reference', seenIn: [{ tag: '@image2', observedState: 'on' }] });
  const p = norm(inf);
  const sky = p.sources.find((s) => s.kind === 'sky');
  assert.equal(sky.stateAuthority, 'inferred-uncertain');
  const cov = p.sources.map((s) => ({ emitterId: s.id, noReachReason: 'its light does not reach this shot' }));
  // Denis 9.12: an uncertain sky may light weakly (never a fixture); an assumed lamp may only motivate.
  const cov2 = cov.map((x) => (x.emitterId === sky.id ? { emitterId: sky.id, noReachReason: null } : x));
  assert.doesNotThrow(() => checkCoverage({ contributions: [{ emitterId: sky.id, hardness: 'soft', role: 'fill' }], sourceCoverage: cov2 }, { contributions: [{ emitterId: sky.id }] }, p));
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: sky.id, hardness: 'hard', role: 'key' }], sourceCoverage: cov2 }, { contributions: [{ emitterId: sky.id }] }, p), /only weak light/);
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: sky.id }], sourceCoverage: cov }, { contributions: [{ emitterId: sky.id }] }, p), /not both/);
  const lampInf = PORTRAIT(); lampInf.sources.push({ localId: 'l9', kind: 'desk lamp', coordMode: 'position', sceneCoord: { bearing: 'axis-right', radius: 'near', elevation: 'level' }, state: 'on', stateEvidence: 'inferred' });
  const pl = norm(lampInf); const l9 = pl.sources.find((x) => x.kind === 'desk lamp');
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: l9.id }], sourceCoverage: pl.sources.map((x) => ({ emitterId: x.id, noReachReason: 'its light does not reach this shot' })) }, { contributions: [{ emitterId: l9.id }] }, pl), /may only motivate/);
  assert.equal(internalLeak('warm light from contribution:c1', null), 'contribution:c1');
  assert.equal(internalLeak('soft light: warm and low', null), null);
  assert.equal(internalLeak(`glow of ${a.sources[0].id}`, a), a.sources[0].id);
});

test('x137: "only light" keeps the named sources and keeps the others physically on but out of this shot; one display noun per group; common nouns get "the"', async () => {
  const { portraitScene } = await import('../src/scene-portrait.js');
  const typed = 'Evening café from @image2: the woman from @image1 sips her coffee. The pendant lamp is the only light.';
  const raw = PORTRAIT();
  assert.throws(() => normalizePortrait(raw, { typed, tags: TAGS }), /authorExclusive/);
  raw.authorExclusive = { quote: 'The pendant lamp is the only light.', sourceLocalIds: ['lamp'] };
  const p = normalizePortrait(raw, { typed, tags: TAGS });
  const win = p.sources.find((x) => x.kind === 'window');
  assert.equal(win.state, 'on', 'the window keeps its physical state');
  assert.ok(win.excludedByAuthor && /only light/.test(win.noReachReason));
  assert.equal(portraitScene(p).emitters.find((e) => e.id === win.id).state, 'off', 'but it does not light this shot');
  assert.throws(() => checkCoverage({ contributions: [{ emitterId: win.id }], sourceCoverage: p.sources.map((x) => ({ emitterId: x.id, noReachReason: null })) }, { contributions: [{ emitterId: win.id }] }, p), /kept out of this shot/);
  // Display nouns.
  const two = PORTRAIT();
  two.objects.push({ localId: 'pendant2', kind: 'light-fixture', name: 'Ceiling Pendant', evidence: 'reference', refTag: '@image2', refBox: [0.85, 0.05, 0.95, 0.2] });
  two.sources.push({ ...two.sources[0], localId: 'lamp2', kind: 'ceiling pendant', objectLocalId: 'pendant2', seenIn: [{ tag: '@image2', refBox: [0.85, 0.05, 0.95, 0.2], observedState: 'on' }] });
  two.groups = [{ localId: 'g1', members: ['lamp', 'lamp2'] }];
  const q = norm(two);
  assert.equal(new Set(q.sources.filter((x) => x.sourceClass === 'fixture').map((x) => x.displayKind)).size, 1, 'one noun for the group');
  assert.equal(q.objects.find((o) => o.localId === 'pendant2').name, 'the ceiling pendant');
  // A repeat with another state is refused, a compatible one merged.
  const bad = PORTRAIT(); bad.sources.push({ ...bad.sources[0], localId: 'lampx', state: 'off', seenIn: [{ ...bad.sources[0].seenIn[0], observedState: 'off' }] });
  assert.throws(() => norm(bad), /different states/);
});

test('x138: the "only light" quote must say so and name the kept sources; a plural keeps every source of that kind', () => {
  const typed = 'Evening café from @image2: the woman from @image1 sips her coffee. The pendant lamps are the only light.';
  const two = PORTRAIT();
  two.objects.push({ localId: 'pendant2', kind: 'light-fixture', name: 'the pendant lamp', evidence: 'reference', refTag: '@image2', refBox: [0.85, 0.05, 0.95, 0.2] });
  two.sources.push({ ...two.sources[0], localId: 'lamp2', objectLocalId: 'pendant2', seenIn: [{ tag: '@image2', refBox: [0.85, 0.05, 0.95, 0.2], observedState: 'on' }] });
  const n = (raw) => normalizePortrait(raw, { typed, tags: TAGS });
  assert.throws(() => n({ ...two, authorExclusive: { quote: 'The pendant lamps are the only light.', sourceLocalIds: ['lamp'] } }), /keeps every source it names/);
  assert.throws(() => n({ ...two, authorExclusive: { quote: 'The pendant lamps are the only light.', sourceLocalIds: ['win'] } }), /does not name/);
  assert.throws(() => n({ ...two, authorExclusive: { quote: 'the woman', sourceLocalIds: ['lamp', 'lamp2'] } }), /does not say/);
  const p = n({ ...two, authorExclusive: { quote: 'The pendant lamps are the only light.', sourceLocalIds: ['lamp', 'lamp2'] } });
  assert.equal(p.sources.filter((x) => x.excludedByAuthor).length, 1);
  assert.deepEqual([...new Set(p.sources.filter((x) => x.sourceClass === 'fixture').map((x) => x.displayKind))], ['pendant lamp']);
});

test('x141: an off source says exactly "off"; "the only light in <place words> is …" is the author\'s only-light grammar', async () => {
  const off = PORTRAIT(); off.sources[0].state = 'off'; off.sources[0].seenIn[0].observedState = 'off';
  const po = norm(off);
  const [a, b] = po.sources.map((s) => s.id);
  const rows = (why) => [{ emitterId: a, noReachReason: why }, { emitterId: b, noReachReason: 'outside this shot, behind the camera' }];
  assert.throws(() => checkCoverage({ contributions: [], sourceCoverage: rows('switched off for the evening') }, { contributions: [] }, po), /exactly "off"/);
  assert.doesNotThrow(() => checkCoverage({ contributions: [], sourceCoverage: rows('off') }, { contributions: [] }, po));
  const { EXCLUSIVE } = await import('../src/scene-portrait.js');
  for (const t of ['The only light in the room is the ceiling lamp.', 'The only light in the old dark hall comes from the candles.', 'The pendant lamps are the only light.']) assert.ok(EXCLUSIVE.test(t), t);
  assert.ok(!EXCLUSIVE.test('The light in the room is warm. The only problem is the noise.'));
});

test('x143: a known source has boxed sightings and a place', () => {
  const nb = PORTRAIT(); nb.sources[0].seenIn = nb.sources[0].seenIn.map((v) => ({ ...v, refBox: undefined }));
  assert.throws(() => norm(nb), /sighting without its refBox/);
  const np = PORTRAIT(); const s0 = np.sources[1]; delete s0.sceneCoord; s0.anchor = null; s0.objectLocalId = null;
  assert.throws(() => norm(np), /has no place/);
});

test('x144: a generic noun names a source only when unambiguous (English and Russian); a light fixture needs its source; an empty coordinate is no place', () => {
  const g1 = PORTRAIT(); g1.sources[0] = { ...g1.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'The lamp is off' };
  assert.equal(norm(g1, `${TYPED} The lamp is off.`).sources.find((s) => s.kind === 'pendant lamp').state, 'off');
  const g2 = PORTRAIT(); g2.sources[0] = { ...g2.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'Лампа выключена' };
  assert.equal(norm(g2, `${TYPED} Лампа выключена.`).sources.find((s) => s.kind === 'pendant lamp').state, 'off');
  // Two lamps and "the lamp": ambiguous.
  const g3 = PORTRAIT(); g3.objects.push({ ...g3.objects[3], localId: 'pendant2', refBox: [0.5, 0.05, 0.6, 0.2] });
  g3.sources.push({ ...g3.sources[0], localId: 'lamp2', objectLocalId: 'pendant2', seenIn: [{ tag: '@image2', refBox: [0.5, 0.05, 0.6, 0.2], observedState: 'on' }] });
  g3.sources[0] = { ...g3.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'The lamp is off' };
  assert.throws(() => norm(g3, `${TYPED} The lamp is off.`), (e) => e instanceof AuthorAmbiguity && /Say which one/.test(e.message));
  const f = PORTRAIT(); f.sources = f.sources.filter((s) => s.localId !== 'lamp');
  assert.throws(() => norm(f), /light-fixture objects without a source/);
  const e = PORTRAIT(); const w = e.sources[1]; w.sceneCoord = {}; w.objectLocalId = null; w.anchor = null;
  assert.throws(() => norm(e), /has no place/);
});

test('x145: generic words are whole words (рассвет is not свет); a Cyrillic generic object name stays ambiguous; collective claims compare words; a visible fixture has a known state; an anchor must lead somewhere placed', () => {
  const r1 = PORTRAIT(); r1.sources[0] = { ...r1.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'на рассвете' };
  assert.throws(() => norm(r1, `${TYPED} Она пьёт кофе на рассвете.`), /does not name it/);
  const two = () => { const p = PORTRAIT(); p.objects[3].name = 'светильник'; p.objects.push({ ...p.objects[3], localId: 'pendant2', refBox: [0.5, 0.05, 0.6, 0.2] }); p.sources.push({ ...p.sources[0], localId: 'lamp2', objectLocalId: 'pendant2', seenIn: [{ tag: '@image2', refBox: [0.5, 0.05, 0.6, 0.2], observedState: 'on' }] }); return p; };
  const c1 = two(); c1.sources[0] = { ...c1.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'Светильник выключен' };
  assert.throws(() => norm(c1, `${TYPED} Светильник выключен.`), AuthorAmbiguity);
  const c2 = two(); for (const s of [c2.sources[0], c2.sources[2]]) Object.assign(s, { state: 'off', stateEvidence: 'author' });
  c2.sources[0].authorQuote = 'The lamps are off.'; c2.sources[2].authorQuote = 'The lamps are off';
  assert.deepEqual(norm(c2, `${TYPED} The lamps are off.`).sources.filter((s) => s.kind === 'pendant lamp').map((s) => s.state), ['off', 'off']);
  const u = PORTRAIT(); u.sources[0] = { ...u.sources[0], state: 'uncertain' };
  assert.throws(() => norm(u), /without a source that is on or off/);
  const a = PORTRAIT(); const w = a.sources[1]; delete w.sceneCoord; w.objectLocalId = null; w.anchor = { relation: null, objectLocalId: 'shelves', words: 'by the shelves' };
  assert.throws(() => norm(a), /has no place/);
});

test('x146: "lamp" is a lamp, not a lantern; a known source keeps its object', () => {
  const mixed = () => { const p = PORTRAIT(); p.objects.push({ localId: 'lantern', kind: 'light-fixture', name: 'the lantern', evidence: 'reference', refTag: '@image2', refBox: [0.5, 0.5, 0.55, 0.6] }); p.sources.push({ localId: 'lan', kind: 'lantern', objectLocalId: 'lantern', sceneCoord: { bearing: 'axis-right', radius: 'mid', elevation: 'level' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.5, 0.5, 0.55, 0.6], observedState: 'on' }], colour: 'warm', hardness: 'soft', size: 'small' }); return p; };
  const m = mixed(); m.sources[0] = { ...m.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'The lamp is off' };
  assert.equal(norm(m, `${TYPED} The lamp is off.`).sources.find((s) => s.kind === 'pendant lamp').state, 'off');
  const only = mixed(); only.sources = only.sources.filter((s) => s.localId !== 'lamp'); only.objects = only.objects.filter((o) => o.localId !== 'pendant');
  only.sources = only.sources.map((s) => (s.localId === 'lan' ? { ...s, state: 'off', stateEvidence: 'author', authorQuote: 'The lamp is off' } : s));
  assert.throws(() => norm(only, `${TYPED} The lamp is off.`), /does not name it/);
  const loose = PORTRAIT(); loose.sources[1] = { ...loose.sources[1], objectLocalId: null };
  assert.throws(() => norm(loose), /sources without their object/);
});

test('x147: "only light" uses the same naming as state claims; a skylight is an opening with its object; a daylight lamp is a fixture', () => {
  const T = `${TYPED} The lamp is the only light.`;
  const mixed = () => { const p = PORTRAIT(); p.objects.push({ localId: 'lantern', kind: 'light-fixture', name: 'the lantern', evidence: 'reference', refTag: '@image2', refBox: [0.5, 0.5, 0.55, 0.6] }); p.sources.push({ localId: 'lan', kind: 'lantern', objectLocalId: 'lantern', sceneCoord: { bearing: 'axis-right', radius: 'mid', elevation: 'level' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.5, 0.5, 0.55, 0.6], observedState: 'on' }], colour: 'warm', hardness: 'soft', size: 'small' }); return p; };
  const keepLantern = mixed(); keepLantern.authorExclusive = { quote: 'The lamp is the only light', sourceLocalIds: ['lan'] };
  assert.throws(() => norm(keepLantern, T), /does not name lan/);
  const keepLamp = mixed(); keepLamp.authorExclusive = { quote: 'The lamp is the only light', sourceLocalIds: ['lamp'] };
  const p = norm(keepLamp, T);
  assert.equal(p.sources.find((s) => s.kind === 'lantern').cut, 'author');
  const sky = PORTRAIT(); sky.objects.push({ localId: 'sk', kind: 'architecture', name: 'the skylight', evidence: 'reference', refTag: '@image2', refBox: [0.4, 0, 0.6, 0.05] });
  sky.sources.push({ localId: 'skl', kind: 'skylight', objectLocalId: 'sk', sceneCoord: { bearing: 'axis-forward', radius: 'mid', elevation: 'high' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.4, 0, 0.6, 0.05], observedState: 'on' }], colour: 'cool', hardness: 'soft', size: 'area' });
  sky.authorExclusive = { quote: 'The skylight is the only light', sourceLocalIds: ['skl'] };
  assert.equal(norm(sky, `${TYPED} The skylight is the only light.`).sources.find((s) => s.kind === 'skylight').cut, undefined);
  const noObj = PORTRAIT(); noObj.sources.push({ localId: 'skl', kind: 'skylight', sceneCoord: { bearing: 'axis-forward', radius: 'mid', elevation: 'high' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.4, 0, 0.6, 0.05], observedState: 'on' }] });
  assert.throws(() => norm(noObj), /sources without their object/);
  const dl = PORTRAIT(); dl.sources.push({ localId: 'dl', kind: 'daylight lamp', sceneCoord: { bearing: 'axis-right', radius: 'near', elevation: 'high' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.8, 0.1, 0.9, 0.2], observedState: 'on' }] });
  assert.throws(() => norm(dl), /sources without their object/);
});

test('x148: one resolver — a singular generic keeps exactly one candidate, a plural keeps all; objectless only for real sun and sky; the place object is recorded', () => {
  const lamps = () => { const p = PORTRAIT(); p.objects.push({ localId: 'tl', kind: 'light-fixture', name: 'the table lamp', evidence: 'reference', refTag: '@image2', refBox: [0.1, 0.5, 0.15, 0.6] });
    p.sources.push({ localId: 'tls', kind: 'table lamp', objectLocalId: 'tl', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'level' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.1, 0.5, 0.15, 0.6], observedState: 'on' }] }); return p; };
  const one = lamps(); one.authorExclusive = { quote: 'The lamp is the only light', sourceLocalIds: ['lamp'] };
  assert.throws(() => norm(one, `${TYPED} The lamp is the only light.`), AuthorAmbiguity);
  const some = lamps(); some.authorExclusive = { quote: 'The lamps are the only light', sourceLocalIds: ['lamp'] };
  assert.throws(() => norm(some, `${TYPED} The lamps are the only light.`), /keeps every source it names/);
  const all = lamps(); all.authorExclusive = { quote: 'The lamps are the only light', sourceLocalIds: ['lamp', 'tls'] };
  assert.equal(norm(all, `${TYPED} The lamps are the only light.`).sources.find((s) => s.kind === 'window').cut, 'author');
  const proj = PORTRAIT(); proj.sources.push({ localId: 'pj', kind: 'daylight projector', sceneCoord: { bearing: 'axis-right', radius: 'near', elevation: 'high' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0.8, 0.1, 0.9, 0.2], observedState: 'on' }] });
  assert.throws(() => norm(proj), /sources without their object/);
  const pl = PORTRAIT(); pl.place.objectLocalId = 'window';
  const pp = norm(pl);
  assert.equal(pp.place.objectId, pp.objects.find((o) => o.localId === 'window').id);
  const bad = PORTRAIT(); bad.place.objectLocalId = 'table';
  assert.throws(() => norm(bad), /place.objectLocalId must be an architecture object/);
});

test('x149: a specific name shared by two sources asks the author; a full object name picks one; the words must agree with the state; moonlight needs no object; the place object is required', () => {
  const twoTable = () => { const p = PORTRAIT();
    for (const [id, nm, x] of [['t1', 'the left table lamp', 0.1], ['t2', 'the right table lamp', 0.8]]) {
      p.objects.push({ localId: id, kind: 'light-fixture', name: nm, evidence: 'reference', refTag: '@image2', refBox: [x, 0.5, x + 0.05, 0.6] });
      p.sources.push({ localId: `${id}s`, kind: 'table lamp', objectLocalId: id, sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'level' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [x, 0.5, x + 0.05, 0.6], observedState: 'on' }] });
    } return p; };
  const amb = twoTable(); amb.sources[2] = { ...amb.sources[2], state: 'off', stateEvidence: 'author', authorQuote: 'The table lamp is off' };
  assert.throws(() => norm(amb, `${TYPED} The table lamp is off.`), AuthorAmbiguity);
  const pick = twoTable(); pick.sources[3] = { ...pick.sources[3], state: 'off', stateEvidence: 'author', authorQuote: 'The right table lamp is off' };
  assert.equal(norm(pick, `${TYPED} The right table lamp is off.`).sources.filter((s) => s.kind === 'table lamp').map((s) => s.state).sort().join(), 'off,on');
  const inv = PORTRAIT(); inv.sources[0] = { ...inv.sources[0], state: 'on', stateEvidence: 'author', authorQuote: 'The pendant lamp is off' };
  assert.throws(() => norm(inv, `${TYPED} The pendant lamp is off.`), /say off, not on/);
  const inv2 = PORTRAIT(); inv2.sources[0] = { ...inv2.sources[0], state: 'off', stateEvidence: 'author', authorQuote: 'Подвесная лампа горит' };
  assert.throws(() => norm(inv2, `${TYPED} Подвесная лампа горит.`), /say on, not off/);
  const moon = PORTRAIT(); moon.sources.push({ localId: 'mn', kind: 'moonlight', coordMode: 'incoming-direction', sceneCoord: { bearing: 'axis-left', elevation: 'high' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [0, 0, 0.2, 0.2], observedState: 'on' }] });
  assert.ok(norm(moon).sources.some((s) => s.kind === 'moonlight'));
  const noPlace = PORTRAIT(); delete noPlace.place.objectLocalId;
  assert.throws(() => norm(noPlace), /place.objectLocalId is missing/);
});

test('x150: several explicit names or a plural with shared head name those sources; negative contractions say off', () => {
  const twoTable = () => { const p = PORTRAIT();
    for (const [id, nm, x] of [['t1', 'the left table lamp', 0.1], ['t2', 'the right table lamp', 0.8]]) {
      p.objects.push({ localId: id, kind: 'light-fixture', name: nm, evidence: 'reference', refTag: '@image2', refBox: [x, 0.5, x + 0.05, 0.6] });
      p.sources.push({ localId: `${id}s`, kind: 'table lamp', objectLocalId: id, sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'level' }, state: 'on', stateEvidence: 'reference', seenIn: [{ tag: '@image2', refBox: [x, 0.5, x + 0.05, 0.6], observedState: 'on' }] });
    } return p; };
  for (const q of ['The left table lamp and the right table lamp are off', 'The left and right table lamps are off']) {
    const p = twoTable(); for (const i of [2, 3]) p.sources[i] = { ...p.sources[i], state: 'off', stateEvidence: 'author', authorQuote: q };
    assert.deepEqual(norm(p, `${TYPED} ${q}.`).sources.filter((s) => s.kind === 'table lamp').map((s) => s.state), ['off', 'off'], q);
  }
  for (const q of ["The pendant lamp isn't lit", 'The pendant lamp isn’t lit', "The pendant lamp won't be lit"]) {
    const ok = PORTRAIT(); ok.sources[0] = { ...ok.sources[0], state: 'off', stateEvidence: 'author', authorQuote: q };
    assert.equal(norm(ok, `${TYPED} ${q}.`).sources.find((s) => s.kind === 'pendant lamp').state, 'off', q);
    const bad = PORTRAIT(); bad.sources[0] = { ...bad.sources[0], state: 'on', stateEvidence: 'author', authorQuote: q };
    assert.throws(() => norm(bad, `${TYPED} ${q}.`), /say off, not on/, q);
  }
});

test('x151: an author-named fixture with an uncertain source still counts for ambiguity; negated base verbs and negated off-words', () => {
  const T = `${TYPED} There are two street lamps. The lamp is off.`;
  const p = PORTRAIT();
  for (const [id, x] of [['sl1', 0.1], ['sl2', 0.8]]) p.objects.push({ localId: id, kind: 'light-fixture', name: id === 'sl1' ? 'the near street lamp' : 'the far street lamp', evidence: 'author', authorQuote: 'two street lamps', sceneCoord: { bearing: 'axis-right', radius: 'far', elevation: 'high' } });
  p.sources.push({ localId: 'sls1', kind: 'street lamp', objectLocalId: 'sl1', sceneCoord: { bearing: 'axis-right', radius: 'far', elevation: 'high' }, state: 'off', stateEvidence: 'author', authorQuote: 'The lamp is off' });
  p.sources.push({ localId: 'sls2', kind: 'street lamp', objectLocalId: 'sl2', sceneCoord: { bearing: 'axis-right', radius: 'far', elevation: 'high' }, state: 'uncertain', stateEvidence: 'inferred' });
  p.sources = p.sources.filter((x) => x.localId !== 'lamp'); p.objects = p.objects.filter((o) => o.localId !== 'pendant');
  assert.throws(() => norm(p, T), AuthorAmbiguity);
  for (const [q, st] of [["The pendant lamp doesn't glow", 'off'], ["The pendant lamp isn't off", 'on'], ['Подвесная лампа не выключена', 'on']]) {
    const good = PORTRAIT(); good.sources[0] = { ...good.sources[0], state: st, stateEvidence: 'author', authorQuote: q };
    assert.equal(norm(good, `${TYPED} ${q}.`).sources.find((s) => s.kind === 'pendant lamp').state, st, q);
    const bad = PORTRAIT(); bad.sources[0] = { ...bad.sources[0], state: st === 'on' ? 'off' : 'on', stateEvidence: 'author', authorQuote: q };
    assert.throws(() => norm(bad, `${TYPED} ${q}.`), /say/, q);
  }
});

test('Codex x171: a source position needs evidence — a guessed side is dropped to its height; a sighting or side words keep it', () => {
  const typed = 'A kitchen at night: the woman from @image1 talks. The ceiling lamp is the only light.';
  const raw = (lamp = {}) => ({
    version: PORTRAIT().version,
    place: { objectLocalId: 'o1', insideOutside: 'interior', scale: 'medium room' },
    objects: [
      { localId: 'o1', kind: 'architecture', name: 'the kitchen', evidence: 'author', authorQuote: 'kitchen', sceneCoord: { bearing: 'centre', radius: 'contact', elevation: 'level' } },
      { localId: 'o2', kind: 'person', name: 'the woman', evidence: 'author', authorQuote: 'the woman', refTag: '@image1' },
      { localId: 'o3', kind: 'light-fixture', name: 'the ceiling lamp', evidence: 'author', authorQuote: 'The ceiling lamp', anchor: { relation: 'on', objectLocalId: 'o1', words: 'on the kitchen ceiling' }, sceneCoord: { bearing: 'axis-forward', radius: 'mid', elevation: 'overhead' }, ...(lamp.obj || {}) },
    ],
    sources: [{ localId: 's1', kind: 'ceiling lamp', objectLocalId: 'o3', state: 'on', stateEvidence: 'author', authorQuote: 'The ceiling lamp is the only light', sceneCoord: { bearing: 'axis-forward', radius: 'mid', elevation: 'overhead' }, family: 'unknown', ...(lamp.src || {}) }],
    authorExclusive: { quote: lamp.excl || 'The ceiling lamp is the only light', sourceLocalIds: ['s1'] },
  });
  const n = (r, t = typed) => normalizePortrait(r, { typed: t, tags: [{ tag: 'image1' }] });
  const a = n(raw());
  assert.deepEqual(a.sources[0].sceneCoord, { bearing: null, radius: null, elevation: 'overhead' });
  assert.equal(a.sources[0].positionEvidence, 'height-only');
  assert.equal(a.objects.find((o) => o.name === 'the ceiling lamp').sceneCoord.bearing, null, 'its fixture too');
  // Every guessed side gives the same portrait.
  const b = n(raw({ src: { sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'overhead' } }, obj: { sceneCoord: { bearing: 'back-right', radius: 'far', elevation: 'overhead' } } }));
  assert.equal(a.fingerprint, b.fingerprint);
  // The author's side words keep it.
  const t2 = 'A kitchen at night: the woman from @image1 talks. The ceiling lamp behind her is the only light.';
  const c = n(raw({ src: { authorQuote: 'The ceiling lamp behind her is the only light' }, excl: 'The ceiling lamp behind her is the only light' }), t2);
  assert.equal(c.sources[0].sceneCoord.bearing, 'axis-forward');
  assert.equal(c.sources[0].positionEvidence, 'side');
});

test('Codex x172/x173: relational words place a source only through a placed thing; a source with no height and no anchor is not placed', () => {
  const n = (typed, objects, src) => normalizePortrait({ version: PORTRAIT().version, place: { objectLocalId: 'o1', insideOutside: 'interior', scale: 'medium room' }, objects: [{ localId: 'o1', kind: 'architecture', name: 'the room', evidence: 'author', authorQuote: 'room', sceneCoord: { bearing: 'centre', radius: 'contact', elevation: 'level' } }, ...objects], sources: [src] }, { typed, tags: [{ tag: 'image1' }] });
  const lamp = (extra = {}) => ({ localId: 'o3', kind: 'light-fixture', name: 'the reading lamp', evidence: 'author', authorQuote: 'reading lamp', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'level' }, ...extra });
  const src = (extra = {}) => ({ localId: 's1', kind: 'reading lamp', objectLocalId: 'o3', state: 'on', stateEvidence: 'author', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'level' }, family: 'unknown', ...extra });
  // Beside a window nothing places: a height only.
  const t1 = 'In a room at night, the reading lamp beside the window is on.';
  const w = { localId: 'o4', kind: 'architecture', name: 'the window', evidence: 'author', authorQuote: 'window' };
  const a = n(t1, [w, lamp({ anchor: { relation: 'beside', objectLocalId: 'o4', words: 'beside the window' } })], src({ authorQuote: 'the reading lamp beside the window is on' }));
  assert.equal(a.sources[0].positionEvidence, 'height-only');
  // By her bed, the bed seen on a picture: placed.
  const t2 = 'In a room at night, the reading lamp by her bed is on. @image1';
  const bed = { localId: 'o5', kind: 'prop', name: 'the bed', evidence: 'reference', refTag: '@image1', refBox: [0.1, 0.5, 0.6, 0.9] };
  const b = n(t2, [bed, lamp({ anchor: { relation: 'by', objectLocalId: 'o5', words: 'by her bed' } })], src({ authorQuote: 'the reading lamp by her bed is on' }));
  assert.equal(b.sources[0].positionEvidence, 'side');
  // No height, no anchor, nothing: not placed (no fail-open).
  const t3 = 'In a room, the reading lamp is on.';
  assert.throws(() => n(t3, [lamp({ sceneCoord: null })], src({ authorQuote: 'the reading lamp is on', sceneCoord: null })), /has no place/);
  // An all-null coordinate is no height either (Codex x174).
  const nul = { bearing: null, radius: null, elevation: null };
  assert.throws(() => n(t3, [lamp({ sceneCoord: nul })], src({ authorQuote: 'the reading lamp is on', sceneCoord: nul })), /has no place/);
  // "To the left of the window" is relational: the window is not placed, so a height only.
  const t4 = 'In a room at night, the reading lamp to the left of the window is on.';
  const d = n(t4, [w, lamp({ sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } })], src({ authorQuote: 'the reading lamp to the left of the window is on', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } }));
  assert.equal(d.sources[0].positionEvidence, 'height-only');
  // "On the left wall" is a side of the room: kept.
  const t5 = 'In a room at night, the reading lamp on the left wall is on.';
  const e = n(t5, [lamp({ sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } })], src({ authorQuote: 'the reading lamp on the left wall is on', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } }));
  assert.equal(e.sources[0].positionEvidence, 'side');
  // "On the left side of the window" is relational (Codex x175).
  const t6 = 'In a room at night, the reading lamp on the left side of the window is on.';
  const f = n(t6, [w, lamp({ sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } })], src({ authorQuote: 'the reading lamp on the left side of the window is on', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } }));
  assert.equal(f.sources[0].positionEvidence, 'height-only');
});

test('Codex x174: a person with no side stands where the placed thing they are anchored to stands', () => {
  const raw = PORTRAIT();
  const w = raw.objects.find((o) => o.kind === 'person');
  const table = raw.objects.find((o) => o.localId !== w.localId && o.refBox && o.kind !== 'architecture' && o.kind !== 'light-fixture');
  if (!table) return;
  table.sceneCoord = { bearing: 'centre', radius: 'contact', elevation: 'low' };
  w.sceneCoord = { bearing: null, radius: 'near', elevation: 'level' };
  w.anchor = { relation: 'at', objectLocalId: table.localId, words: 'at the table' };
  const p = norm(raw);
  assert.equal(p.objects.find((o) => o.kind === 'person').sceneCoord.bearing, 'centre');
  // A window seen on the picture places her too (an architecture object that is not the place itself — Codex x175).
  const r2 = PORTRAIT();
  const w2 = r2.objects.find((o) => o.kind === 'person');
  const win = r2.objects.find((o) => o.kind === 'architecture' && o.refBox && o.localId !== r2.place?.objectLocalId);
  if (win) {
    win.sceneCoord = { bearing: 'axis-left', radius: 'near', elevation: 'level' };
    w2.sceneCoord = { bearing: null, radius: null, elevation: 'level' };
    w2.anchor = { relation: 'at', objectLocalId: win.localId, words: 'at the window' };
    assert.equal(norm(r2).objects.find((o) => o.kind === 'person').sceneCoord.bearing, 'axis-left');
    // Opposite the window is somewhere else: she stays unplaced (Codex x177).
    w2.anchor = { relation: 'opposite', objectLocalId: win.localId, words: 'opposite the window' };
    assert.equal(norm(r2).objects.find((o) => o.kind === 'person').sceneCoord.bearing, null);
  }
});

test('Codex x183: a box on a picture that is not of the place is no evidence of where a source stands', () => {
  const raw = PORTRAIT();
  const src = raw.sources.find((x) => (x.seenIn || []).length);
  const tag = src.seenIn[0].tag;
  const place = normalizePortrait(raw, { typed: TYPED, tags: [{ tag: 'image1', role: 'character' }, { tag: tag.replace('@', ''), role: 'place' }] });
  assert.equal(place.sources.find((x) => x.localId === src.localId).positionEvidence, 'side');
  const other = normalizePortrait(PORTRAIT(), { typed: TYPED, tags: [{ tag: 'image1', role: 'character' }, { tag: tag.replace('@', ''), role: 'product' }] });
  const o = other.sources.find((x) => x.localId === src.localId);
  assert.notEqual(o.positionEvidence, 'side');
});

test('Codex x184: a fixture seen only on a picture that is not of the place, with no coordinate or anchor, has no place', () => {
  const raw = PORTRAIT();
  const src = raw.sources.find((x) => (x.seenIn || []).length && x.objectLocalId);
  const fx = raw.objects.find((o) => o.localId === src.objectLocalId);
  const tag = src.seenIn[0].tag.replace('@', '');
  src.sceneCoord = null; src.anchor = null; fx.sceneCoord = null; fx.anchor = null;
  assert.throws(() => normalizePortrait(raw, { typed: TYPED, tags: [{ tag: 'image1', role: 'character' }, { tag, role: 'product' }] }), /has no place/);
});
