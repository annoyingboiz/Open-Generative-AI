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
  assert.equal(TYPED.slice(s3.start, s3.end), 'Soft warm light from the pendant lamps');
});

test('locateSpan: pieces around an ellipsis must be there in order; Cyrillic and emoji keep offsets', () => {
  const s = locateSpan(TYPED, 'A woman … sits at a wooden table');
  assert.equal(TYPED.slice(s.start, s.end), 'A woman in a light linen shirt sits at a wooden table');
  assert.equal(locateSpan(TYPED, 'wooden table … A woman'), null, 'order matters');
  const ru = '🎬 Девушка сидит за столом и пьёт кофе';
  const r = locateSpan(ru, 'сидит за столом');
  assert.equal(ru.slice(r.start, r.end), 'сидит за столом');
});

test('exactAuthorFacts keeps exact spans from the prompt or a typed label, drops paraphrases, adds author provenance', () => {
  const an = { facts: [
    { id: 'u1', block: 'subject', original: 'A woman in a light linen shirt' },
    { id: 'u2', block: 'action', original: 'she drinks coffee' },
    { id: 'u3', block: 'scene', original: 'corner table by the window' },
  ] };
  const gone = exactAuthorFacts(an, TYPED, [{ tag: 'image2', label: 'Corner table by the window' }]);
  assert.deepEqual(an.facts.map((f) => f.id), ['u1', 'u3']);
  assert.deepEqual(gone.map((f) => f.id), ['u2']);
  assert.equal(an.facts[0].provenance.kind, 'author');
  assert.equal(an.facts[0].sourceRef, 'prompt');
  assert.equal(an.facts[1].sourceRef, 'label:@image2');
  assert.equal(an.facts[1].authorText, 'Corner table by the window');
});

const ANALYSIS = () => {
  const an = { facts: [{ id: 'u1', block: 'subject', original: 'a wooden table', required: true }], droppedFacts: [],
    scene: { environment: { insideOutside: 'interior', scale: 'medium', timeOfDay: 'evening' },
      entities: [{ id: 'p1', kind: 'person', name: 'woman', source: 'user-text', refTag: '@image1' }, { id: 't1', kind: 'furniture', name: 'wooden table', source: 'user-text' }, { id: 'l1', kind: 'fixture', name: 'pendant lamp', source: 'reference-observation', refTag: '@image2' }],
      emitters: [{ id: 'e1', entityId: 'l1', kind: 'pendant', state: 'on', hardness: 'soft', source: 'reference-observation' }],
      references: [{ tag: '@image2', role: 'place', contributes: ['space'], excludes: ['viewpoint'] }] },
    shot: { supportEntityId: 't1' } };
  exactAuthorFacts(an, TYPED, []);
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
  assert.deepEqual(c.lightInventory.sources[0].shots['shot:1'].contributionIds, ['contribution:c1', 'contribution:c2']);
  assert.equal(c.lightInventory.contributions[1].provenance.kind, 'cinematic_addition');
  assert.equal(c.references[0].roleAuthority, 'author');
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
  assert.ok(validateContract(c).hard.some((h) => /field lightInventory missing/.test(h)));
});

test('an entity the director calls the author\'s but which is not in the text stays an unconfirmed claim (soft), never author', () => {
  const an = ANALYSIS();
  an.scene.entities.push({ id: 'v1', kind: 'prop', name: 'vase of tulips', source: 'user-text' });
  const c = buildContract({ typed: TYPED, analysis: an, director: {}, plan: { contributions: [] }, map: {}, departments: {}, prompt: 'x', look: null });
  const o = c.stableObjects.find((x) => x.id === 'object:v1');
  assert.equal(o.provenance.kind, 'default');
  assert.ok(validateContract(c).soft.some((s) => /object:v1: the director called it the author's/.test(s)));
});
