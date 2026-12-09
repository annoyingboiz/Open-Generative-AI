import test from 'node:test';
import assert from 'node:assert/strict';
import { locateSpan, exactAuthorFacts, buildContract, validateContract, sha256 } from '../src/astra-contract.js';

const TYPED = 'A woman in a light linen shirt sits at a wooden table and slowly sips her coffee. Soft warm light from the pendant lamps.';

test('locateSpan: exact span ignoring only case, quote/dash shapes and whitespace runs', () => {
  const s = locateSpan(TYPED, 'sits at a  WOODEN table');
  assert.equal(TYPED.slice(s.start, s.end), 'sits at a wooden table');
  const q = 'She says “hello — there”.';
  const s2 = locateSpan(q, 'says "hello - there"');
  assert.equal(q.slice(s2.start, s2.end), 'says “hello — there”');
  assert.equal(locateSpan(TYPED, 'drinks her coffee slowly'), null, 'a paraphrase is not a span');
  assert.equal(locateSpan(TYPED, ''), null);
  const s3 = locateSpan(TYPED, 'Soft warm light from the pendant lamps.');
  assert.equal(TYPED.slice(s3.start, s3.end), 'Soft warm light from the pendant lamps.', 'the fact\'s own final period is kept when the text has it');
  const s4 = locateSpan(TYPED, 'slowly sips her coffee!');
  assert.equal(TYPED.slice(s4.start, s4.end), 'slowly sips her coffee', 'punctuation the text does not have is not required');
  const v = 'She whispers: "Ещё кофе?" and smiles.';
  const s5 = locateSpan(v, '"Ещё кофе?"');
  assert.equal(v.slice(s5.start, s5.end), '"Ещё кофе?"', 'a verbatim line keeps its quotes and question mark');
  assert.equal(locateSpan(TYPED, 'man in a light'), null, 'no match inside a word ("woman")');
  assert.equal(locateSpan('Use the ﬃ ligature', 'f'), null, 'no match inside a ligature');
  const dec = 'Cafe\u0301 table';
  const s6 = locateSpan(dec, 'Café table');
  assert.equal(dec.slice(s6.start, s6.end), dec, 'composed and decomposed letters are equal');
});

test('locateSpan: pieces around an ellipsis must be there in order; Cyrillic and emoji keep offsets', () => {
  const s = locateSpan(TYPED, 'A woman … sits at a wooden table');
  assert.equal(TYPED.slice(s.start, s.end), 'A woman in a light linen shirt sits at a wooden table');
  assert.equal(locateSpan(TYPED, 'wooden table … A woman'), null, 'order matters');
  assert.equal(locateSpan(TYPED, 'her coffee … Soft warm light'), null, 'pieces stay inside one sentence');
  assert.equal(s.spans.length, 2);
  const ru = '🎬 Девушка сидит за столом и пьёт кофе';
  const r = locateSpan(ru, 'сидит за столом');
  assert.equal(ru.slice(r.start, r.end), 'сидит за столом');
});

test('exactAuthorFacts: exact spans from the prompt or the label of the fact\'s own reference; paraphrases are reported, not dropped', () => {
  const an = { facts: [
    { id: 'u1', block: 'subject', original: 'A woman in a light linen shirt' },
    { id: 'u2', block: 'action', original: 'she drinks coffee' },
    { id: 'u3', block: 'scene', original: 'corner table by the window', tags: ['@image2'] },
    { id: 'u4', block: 'scene', original: 'corner table by the window', tags: ['@image3'] },
  ] };
  const { kept, missing } = exactAuthorFacts(an, TYPED, [{ tag: 'image2', label: 'Corner table by the window (sent to the model as @image1)' }]);
  assert.deepEqual(kept.map((f) => f.id), ['u1', 'u3']);
  assert.deepEqual(missing.map((f) => f.id), ['u2', 'u4'], 'a label only counts for the fact that tags its reference');
  assert.equal(an.facts.length, 4, 'the caller decides; nothing is removed here');
  assert.equal(kept[0].provenance.kind, 'author');
  assert.equal(kept[0].sourceRef, 'prompt');
  assert.equal(kept[1].sourceRef, 'label:@image2');
  assert.equal(kept[1].authorText, 'Corner table by the window');
  assert.equal(kept[1].provenance.locked, false, 'label text is not locked like the prompt');
});

const ANALYSIS = () => {
  const an = { facts: [{ id: 'u1', block: 'subject', original: 'a wooden table', required: true }, { id: 'u2', block: 'light', original: 'Soft warm light from the pendant lamps.', required: true }], droppedFacts: [],
    scene: { environment: { insideOutside: 'interior', scale: 'medium', timeOfDay: 'evening' },
      entities: [{ id: 'p1', kind: 'person', name: 'woman', source: 'user-text', refTag: '@image1' }, { id: 't1', kind: 'furniture', name: 'wooden table', source: 'user-text' }, { id: 'l1', kind: 'fixture', name: 'pendant lamp', source: 'reference-observation', refTag: '@image2' }],
      emitters: [{ id: 'e1', entityId: 'l1', kind: 'pendant', state: 'on', hardness: 'soft', source: 'reference-observation' }],
      references: [{ tag: '@image2', role: 'place', contributes: ['space'], excludes: ['viewpoint'] }] },
    shot: { supportEntityId: 't1' } };
  an.facts = exactAuthorFacts(an, TYPED, []).kept;
  return an;
};
const CONTRACT = (over = {}) => buildContract({ typed: TYPED, analysis: ANALYSIS(), director: { archetypes: [] },
  plan: { contributions: [{ id: 'c1', kind: 'direct', emitterId: 'e1' }, { id: 'c2', kind: 'creative-unseen', motivationEmitterId: 'e1' }] },
  map: { writerView: { visibleEmitters: [{ name: 'pendant lamp', region: 'upper right', where: 'behind the focus' }], focus: { mode: 'fixed' } }, debug: { shot: 'waist', f: 50, n: 1.4 } },
  departments: { B: { state: 'ok' }, C1: { state: 'ok' }, C3: { state: 'ok' }, C4: { state: 'ok' }, E: { state: 'ok' } },
  prompt: 'Subject: …', look: { aperture: 'f/1.4' }, roles: { '@image2': 'place' }, ...over });

test('a built contract is valid: every record has provenance, author facts are byte-identical at their spans, sources keep ids', () => {
  const c = CONTRACT();
  const v = validateContract(c);
  assert.deepEqual(v.hard, []);
  assert.equal(c.schema, 'astra-scene/5');
  assert.equal(c.lightInventory.sources[0].id, 'light:e1');
  assert.equal(c.lightInventory.sources[0].shots['shot:1'].visible, true);
  assert.deepEqual(c.lightInventory.sources[0].shots['shot:1'].contributionIds, ['contribution:c1']);
  assert.equal(c.lightInventory.contributions[1].provenance.kind, 'cinematic_addition');
  assert.equal(c.lightInventory.contributions[1].sourceId, 'addition:c2', 'an invisible film light is its own record');
  assert.deepEqual(c.lightInventory.cinematicAdditions, [{ id: 'addition:c2', visibleFixture: false, motivationSourceId: 'light:e1', direction: null, hardness: null, colour: null }]);
  assert.equal(c.references[0].roleAuthority, 'ui');
  assert.equal(c.references[0].provenance.kind, 'panel', 'a UI role is panel provenance, not an author span');
  assert.ok(c.requestId);
  assert.equal(c.assembly.promptHash, sha256('Subject: …'));
  // The woman is called the author's by the director but "woman" is in the text → author with a span.
  assert.equal(c.subjects[0].provenance.kind, 'author');
});

test('validateContract blocks: failed or reduced department, relabelled observation, span mismatch, missing provenance, hash mismatch', () => {
  let c = CONTRACT({ departments: { B: { state: 'ok' }, C1: { state: 'failed' } } });
  assert.ok(validateContract(c).hard.some((h) => /department C1: failed/.test(h)));
  c = CONTRACT({ departments: { C1: { state: 'reduced' } } });
  assert.ok(validateContract(c).hard.some((h) => /reduced/.test(h)));
  c = CONTRACT(); c.author.facts[0].provenance = { ...c.author.facts[0].provenance, kind: 'reference_observation' };
  assert.ok(validateContract(c).hard.some((h) => /author fact with reference_observation/.test(h)));
  c = CONTRACT(); c.author.facts[0].original = 'a Wooden table';
  assert.ok(validateContract(c).hard.some((h) => /byte-identical/.test(h)));
  c = CONTRACT(); delete c.stableObjects[0].provenance;
  assert.ok(validateContract(c).hard.some((h) => /no provenance/.test(h)));
  c = CONTRACT(); c.assembly.reviewedPrompt = 'changed';
  assert.ok(validateContract(c).hard.some((h) => /hash/.test(h)));
  c = CONTRACT(); c.lightInventory.contributions[0].sourceId = 'light:zz';
  assert.ok(validateContract(c).hard.some((h) => /not in the inventory/.test(h)));
  c = CONTRACT(); delete c.lightInventory;
  assert.ok(validateContract(c).hard.some((h) => /lightInventory missing/.test(h)));
  c = CONTRACT(); delete c.assembly.promptHash;
  assert.ok(validateContract(c).hard.some((h) => /assembly.promptHash missing/.test(h)));
  c = CONTRACT(); c.stableObjects.push({ ...c.stableObjects[0] });
  assert.ok(validateContract(c).hard.some((h) => /duplicate id/.test(h)));
  c = CONTRACT({ departments: { C1: { state: 'pending' } } });
  assert.ok(validateContract(c).hard.some((h) => /pending/.test(h)));
  c = CONTRACT(); c.lightInventory.sources[0].state = 'off';
  assert.ok(validateContract(c).hard.some((h) => /off lights something/.test(h)));
});

test('an entity the director calls the author\'s but which is not in the text stays an unconfirmed claim (soft), never author', () => {
  const an = ANALYSIS();
  an.scene.entities.push({ id: 'v1', kind: 'prop', name: 'vase of tulips', source: 'user-text' });
  const c = buildContract({ typed: TYPED, analysis: an, director: {}, plan: { contributions: [] }, map: {}, departments: {}, prompt: 'x', look: null });
  const o = c.stableObjects.find((x) => x.id === 'object:v1');
  assert.equal(o.provenance.kind, 'default');
  assert.ok(validateContract(c).soft.some((s) => /object:v1: the director called it the author's/.test(s)));
});

test('an author claim matches the typed words despite the director\'s article or plural ("the wooden table", "pendant lamp")', () => {
  const an = ANALYSIS();
  an.scene.entities.push({ id: 'w1', kind: 'furniture', name: 'the wooden table', source: 'user-text' });
  an.scene.emitters.push({ id: 'e2', entityId: null, kind: 'pendant lamp', state: 'on', source: 'user-text' });
  const c = buildContract({ typed: TYPED, analysis: an, director: {}, plan: { contributions: [] }, map: {}, departments: {}, prompt: 'x', look: null });
  assert.equal(c.stableObjects.find((x) => x.id === 'object:w1').provenance.kind, 'author');
  assert.equal(c.lightInventory.sources.find((x) => x.id === 'light:e2').provenance.kind, 'author');
});

test('contract: the camera looks at the person the shot is about and focuses on its target, not the first person (Codex x158)', () => {
  const an = ANALYSIS();
  an.scene.entities.push({ id: 'p2', kind: 'person', name: 'man', source: 'user-text' });
  an.shot.camera = { lookAtEntityId: 'p2' };
  const c = buildContract({ typed: TYPED, analysis: an, director: { archetypes: [] }, plan: { contributions: [] },
    map: { writerView: { focus: { mode: 'fixed' } }, debug: { shot: 'waist', f: 50, n: 1.4, target: 'p2' } }, departments: {}, prompt: 'x', look: null });
  const p2 = c.subjects.find((s) => s.name === 'man').id;
  assert.equal(c.shots[0].camera.lookAtSubjectId, p2);
  assert.equal(c.shots[0].focus.targetEntityId, p2);
  const one = CONTRACT();
  assert.equal(one.shots[0].camera.lookAtSubjectId, one.subjects[0].id, 'one person: that person');
});

test('x161: with a portrait, the contract must reference its light book, and the fingerprint must match the book', async () => {
  const { lightBookFingerprint } = await import('../src/astra-contract.js');
  const c = CONTRACT();
  assert.ok(validateContract(c, { portrait: { sources: [], fingerprint: c.lightInventory.portraitFingerprint } }).hard.some((h) => /light book reference is missing/.test(h)));
  const book = { schema: 'astra-light/1', atlas: 'light-atlas/1', paths: [], claims: [{ id: 'claim:x' }] };
  const withBook = buildContract({ typed: TYPED, analysis: ANALYSIS(), director: { archetypes: [] }, plan: { contributions: [] }, map: { writerView: { focus: { mode: 'fixed' } }, debug: {} }, departments: {}, prompt: 'x', look: null, lightBook: book });
  assert.equal(withBook.lightBook.fingerprint, lightBookFingerprint(book));
  assert.ok(!validateContract(withBook, { lightBook: book }).hard.some((h) => /light book/.test(h)));
  assert.ok(validateContract(withBook, { lightBook: { ...book, claims: [] } }).hard.some((h) => /fingerprint does not match/.test(h)));
});
