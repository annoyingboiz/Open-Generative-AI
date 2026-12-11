import test from 'node:test';
import assert from 'node:assert/strict';
import { ATLAS, FAMILIES, pathsOf, edgeOf, pressureOf, accumulate, protectedClaims, buildLightBook, contributionEdge, EDGE_WORDS, enforceBackground, headNoun, intentClaims, backgroundProtection, modellingEv } from '../src/astra-light.js';
import { paletteWords } from '../src/crew.js';
import { portraitPrompt, lightPrompt } from '../src/crew-prompts.js';

const PLACE_WORDS = /\b(?:caf[eé]|bar|kitchen|restaurant|office|bedroom|street|park|church|club|shop|hotel|classroom|studio|garage|warehouse)\b/i;

test('atlas: universal families (D14) — no kind of place in any key or description; every family has parts', () => {
  for (const [k, f] of Object.entries(ATLAS.families)) {
    assert.ok(!PLACE_WORDS.test(k) && !PLACE_WORDS.test(f.describe || ''), k);
    assert.ok(Array.isArray(f.parts) && f.parts.length, k);
  }
  assert.ok(FAMILIES.includes('shielded-downward-emitter') && FAMILIES.includes('unknown'));
});

test('paths: a shaded lamp is two paths — its shade glows (lights nothing), its lower opening lights; no "mixed" anywhere', () => {
  const p = pathsOf({ id: 'light:a', family: 'shielded-downward-emitter', apertureSize: 'small', sceneCoord: { bearing: 'forward-right', radius: 'near', elevation: 'high' } }, { subjectCoord: { bearing: 'centre' } });
  assert.deepEqual(p.map((x) => x.part), ['shade-glow', 'lower-aperture']);
  assert.equal(p[0].lightsTargets, false);
  assert.equal(p[1].lightsTargets, true);
  for (const x of p) assert.ok(['crisp', 'defined', 'broad', 'shadowless', 'unresolved'].includes(x.edge));
  const bulb = pathsOf({ id: 'light:b', family: 'compact-bare-emitter', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } }, { subjectCoord: { bearing: 'centre' } });
  assert.equal(bulb[0].edge, 'crisp');
  const win = pathsOf({ id: 'light:w', family: 'unfilled-opening', apertureSize: 'area', sceneCoord: { bearing: 'axis-right', radius: 'mid', elevation: 'level' } }, { subjectCoord: { bearing: 'centre' } });
  assert.equal(win[0].edge, 'broad');
  assert.equal(pathsOf({ id: 'light:s', family: 'extended-sky-vault', coordMode: 'incoming-direction' })[0].edge, 'broad', 'a sky has a direction: broad, never even');
  assert.equal(pathsOf({ id: 'light:n', family: 'compact-bare-emitter' })[0].edge, 'unresolved', 'no place known → no guessed distance');
  const viaObject = pathsOf({ id: 'light:o', family: 'compact-bare-emitter', objectId: 'object:x' }, { subjectCoord: { bearing: 'centre' }, portrait: { objects: [{ id: 'object:x', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } }] } });
  assert.equal(viaObject[0].edge, 'crisp', 'the fixture object gives the place');
  assert.equal(pathsOf({ id: 'light:c', family: 'shielded-downward-emitter', apertureSize: 'extended', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } })[1].edge, 'unresolved', 'evidence contradicting the family prior is unresolved');
  assert.equal(pathsOf({ id: 'light:t', family: 'linear-tube-emitter', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } })[0].edge, 'unresolved', 'a line whose axes disagree is unresolved');
  assert.equal(pathsOf({ id: 'light:u', family: 'no-such' })[0].edge, 'unresolved', 'an unknown family is unresolved, never guessed');
  assert.equal(edgeOf([0.8, 1.2]), 'unresolved', 'an interval across a class boundary is unresolved');
});

test('pressure: the Gate 1 phrases push the protected background; darkening statements do not', () => {
  const names = ['the shelves', 'the café'];
  assert.ok(pressureOf('Shelf edges remain faintly visible, with deep shadows between them.', names).length);
  assert.ok(pressureOf('Deep shadows soften toward black; shelf outlines stay readable.', names).some((h) => h.kind === 'detail-legibility'));
  assert.ok(pressureOf('dark shelves stay legible', names).length, 'legible beats dark');
  assert.ok(pressureOf('cream plaster', [], { target: 'background' }).length);
  assert.equal(pressureOf('Behind her the café falls darker than her face.', names).length, 0);
  assert.equal(pressureOf('Warm light grazes her cheekbone.', names).length, 0, 'not about the background');
  const claims = protectedClaims({ background: 'B.', grade: 'G.', guard: 'Only…' }, { backgroundNames: names });
  const acc = accumulate([
    { owner: 'C1', field: 'back', text: 'Shelf edges remain faintly visible, with deep shadows between them.' },
    { owner: 'C4', field: 'blacks', text: 'Deep shadows soften toward black; shelf outlines stay readable.' },
    { owner: 'C4', field: 'palette', text: 'cream plaster', target: 'background' },
  ], claims);
  assert.equal(acc.verdict, 'reject');
  assert.ok(acc.total > acc.limit);
  assert.equal(accumulate([{ owner: 'C4', field: 'palette', text: 'cream plaster', target: 'background' }], claims).verdict, 'ok', 'one real surface colour may stand');
  assert.equal(accumulate([], []).verdict, 'no protected background');
});

test('light book: off sources have no paths; claims come only from a protected plan', () => {
  const book = buildLightBook({ portrait: { sources: [{ id: 'light:a', family: 'compact-bare-emitter', state: 'on' }, { id: 'light:b', family: 'compact-bare-emitter', state: 'off' }] }, lightPlan: null });
  assert.deepEqual(book.paths.map((p) => p.sourceId), ['light:a']);
  assert.deepEqual(book.claims, []);
  assert.equal(book.schema, 'astra-light/1');
});

test('the portrait is asked how a source gives light (family, aperture), never its hardness; C1 is told the edge is not its choice', () => {
  const p = portraitPrompt();
  assert.ok(!/hard\|soft\|mixed/.test(p) && !/"hardness"/.test(p));
  assert.ok(p.includes('shielded-downward-emitter') && p.includes('apertureSize'));
  assert.ok(/not yours to choose/.test(lightPrompt({ modelName: 'Seedance' })));
});

test('contribution edge: direct light takes its source path edge; bounce is broad; unknown source unresolved (no word)', () => {
  const portrait = { sources: [{ id: 'light:b', family: 'compact-bare-emitter', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } }, { id: 'light:w', family: 'unfilled-opening', apertureSize: 'area', sceneCoord: { bearing: 'axis-right', radius: 'mid', elevation: 'level' } }] };
  assert.equal(contributionEdge({ kind: 'direct', emitterId: 'light:b' }, portrait, { subjectCoord: { bearing: 'centre' } }), 'crisp');
  assert.equal(contributionEdge({ kind: 'creative-unseen', motivationEmitterId: 'light:w' }, portrait, { subjectCoord: { bearing: 'centre' } }), 'broad');
  assert.equal(contributionEdge({ kind: 'bounce', emitterId: 'light:b' }, portrait, { subjectCoord: { bearing: 'centre' } }), 'broad');
  assert.equal(contributionEdge({ kind: 'direct', emitterId: 'light:x' }, portrait), 'unresolved');
  assert.equal(contributionEdge({ kind: 'direct', emitterId: 'light:b' }, portrait), 'unresolved', 'an unplaced subject: no distance, no edge (Codex x173)');
  assert.equal(EDGE_WORDS.unresolved, null);
});

test('before the writer: the Gate 1 phrases are taken out of the writer view with a reason; the face results and palette colours stay', () => {
  const names = ['the shelves', 'the café'];
  const claims = protectedClaims({ background: 'B.', grade: 'G.' }, { backgroundNames: names });
  const wv = { lightingResults: [{ results: ['Warm light grazes her cheekbone.'] }, { results: ['A narrow highlight follows her shoulder.', 'Shelf edges remain faintly visible, with deep shadows between them.'] }],
    colour: { palette: ['cream', 'brown'], contrast: 'Gentle midtone contrast.', shadows: 'Dark shelves stay subdued, their edges still readable.' }, style: { parameters: { contrast: 'gentle', colour: 'warm' } } };
  const statements = [...wv.lightingResults.flatMap((l) => l.results.map((r) => ({ owner: 'C1', field: 'r', text: r }))), { owner: 'C4', field: 'blacks', text: wv.colour.shadows }];
  const removed = enforceBackground(wv, accumulate(statements, claims));
  assert.deepEqual(removed.map((r) => r.where).sort(), ['colour shadows', 'light result']);
  assert.deepEqual(wv.lightingResults.flatMap((l) => l.results), ['Warm light grazes her cheekbone.', 'A narrow highlight follows her shoulder.']);
  assert.deepEqual(wv.colour.palette, ['cream', 'brown']);
  assert.equal(paletteWords('cream plaster'), 'cream');
  assert.equal(paletteWords('wood brown'), 'wood brown');
});

test('background names count by their head noun: "readable above the rim" is not about "the pendant above the counter"', () => {
  const names = ['the café', 'the pendant above the near counter', 'the bright window across the street', 'the back-wall shelves', 'the espresso machine'];
  assert.deepEqual(names.map(headNoun), ['café', 'pendant', 'window', 'shelves', 'machine']);
  assert.equal(pressureOf('Faint reflected warmth keeps the shaded cheek readable above the rim.', names).length, 0);
  assert.equal(pressureOf('A faint warm wash reveals the underside of her chin.', names).length, 0);
  assert.ok(pressureOf('Shelf edges remain faintly visible.', names).length);
});

test('material cues are enforced within the budget: one stays, the rest go', () => {
  const claims = protectedClaims({ background: 'B.', grade: 'G.' }, { backgroundNames: ['the café'] });
  const st = [{ owner: 'C4', field: 'palette', text: 'cream', target: 'background' }, { owner: 'C4', field: 'palette', text: 'pale ivory', target: 'background' }];
  const wv = { colour: { palette: ['cream', 'pale ivory', 'brown'] } };
  const removed = enforceBackground(wv, accumulate(st, claims));
  assert.deepEqual(wv.colour.palette, ['cream', 'brown']);
  assert.equal(removed.length, 1);
});

test('director intents become claims; the protected plan wins over a brighter-background wish; a silhouette asks for no protection', () => {
  const ic = intentClaims({ faceOverBackground: 'brighter', modelling: 'gentle', backgroundReadability: 'large-shapes-only' });
  assert.deepEqual(ic.map((c) => c.id), ['claim:intent-face-over-background', 'claim:intent-modelling', 'claim:intent-background-readability']);
  assert.deepEqual(ic[0].evBand, [0.75, 1.5]);
  assert.equal(backgroundProtection(ic).protected, false, 'an intent protects, softly');
  assert.equal(backgroundProtection(intentClaims({ faceOverBackground: 'silhouette' })), null);
  const book = buildLightBook({ lightPlan: { background: 'B.', grade: 'G.' }, intents: { faceOverBackground: 'similar' } });
  assert.equal(book.protection.protected, true);
  assert.equal(book.conflicts[0].resolution, 'protected plan wins');
  assert.equal(modellingEv([{ role: 'key', relativeStrength: 1 }, { role: 'fill', relativeStrength: 0.33 }]), 2.01);
  const b2 = buildLightBook({ intents: { modelling: 'gentle' }, contributions: [{ role: 'key', relativeStrength: 1 }, { role: 'fill', relativeStrength: 0.14 }] });
  assert.equal(b2.checks.modelling.verdict, 'off-band', 'key 1 / fill 0.14 is about 3 EV: not gentle');
});

test('x161: intents are resolved against the protected plan before the light department; enforcement works on the final view by path, the air included', async () => {
  const { resolveIntents, viewStatements, enforceByPath } = await import('../src/astra-light.js');
  const r = resolveIntents({ faceOverBackground: 'similar', backgroundReadability: 'soft-detail', modelling: 'gentle' }, { background: 'B.' });
  // The director's wishes are never rewritten (Codex x221 #1): a plan only exists when they agree; a disagreement is recorded.
  assert.deepEqual([r.intents.faceOverBackground, r.intents.backgroundReadability, r.intents.modelling], ['similar', 'soft-detail', 'gentle']);
  assert.equal(r.conflicts.length, 2);
  assert.ok(r.conflicts.every((c) => c.resolution === 'not rewritten'));
  assert.equal(resolveIntents({ faceOverBackground: 'similar' }, null).conflicts.length, 0, 'no plan, no override');
  const wv = { subject: ['The woman from @image1 wears a pale linen shirt.'], lightingResults: [{ results: ['Warm light grazes her cheekbone.', 'The shelves behind her remain faintly visible.'] }],
    colour: { palette: ['pale linen', 'cream', 'ivory'], contrast: 'gentle' }, atmosphere: { medium: 'none', zones: ['far behind: the far wall stays clearly visible'], physics: ['the background is lifted by clean air'] } };
  const st = viewStatements(wv, { contributions: [{ id: 'c1', targetResults: [{ entityId: 'shelves', effect: 'The shelves behind her remain faintly visible.' }] }], retained: [{ id: 'c1' }], behind: new Set(['shelves']), subjectWords: wv.subject.join(' ').toLowerCase().match(/\p{L}+/gu) });
  const claims = protectedClaims({ background: 'B.', grade: 'G.' }, { backgroundNames: ['the shelves', 'the café'] });
  const removed = enforceByPath(wv, accumulate(st, claims));
  assert.deepEqual(wv.lightingResults[0].results, ['Warm light grazes her cheekbone.']);
  assert.deepEqual(wv.colour.palette, ['pale linen', 'cream'], 'the subject\'s own colour is not background; one light material stays, the next goes');
  assert.deepEqual(wv.atmosphere.zones, []); assert.deepEqual(wv.atmosphere.physics, []);
  assert.ok(removed.every((x) => x.path && x.why));
});

test('D14: no kind of place in any model-facing string of Astra (atlas, director, survey, portrait, departments, writer)', async () => {
  const P = await import('../src/crew-prompts.js');
  // One narrow exemption: the portrait's scale classes (a measurement of size, not a kind of place).
  const S = await import('../src/shot-map-prompts.js');
  const all = (JSON.stringify(ATLAS) + P.lightPrompt({ modelName: 'Seedance' }) + P.atmosPrompt() + P.colourPrompt() + P.portraitPrompt() + P.directorPrompt({ modelName: 'Seedance' }) + P.surveyPrompt({ role: 'place' }) + S.writerPrompt({ modelName: 'Seedance', family: 'seedance' }))
    .replace('"scale":"tabletop|small room|medium room|large interior|long interior|street|landscape"', '').replace('scale (tabletop | small-room | medium-room | large-interior | long-interior | street | landscape)', '').replace('scale: tabletop | small-room | medium-room | large-interior | long-interior | street | landscape', '');
  const hit = all.match(/\b(?:caf[eé]s?|bars?|kitchens?|restaurants?|offices?|bedrooms?|streets?|parks?|churches|clubs?|shops?|hotels?|classrooms?|warehouses?|rooms?)\b/i);
  assert.equal(hit, null, hit && hit[0]);
});

test('9.12 dry runs: "dim bands register behind her" pushes; a sentence about the lamp lighting the shot does not', () => {
  assert.ok(pressureOf('Dim brown shelf bands register behind her without distinct book titles.', ['the rear wall shelves']).length);
  assert.equal(pressureOf('Only the ceiling lamp illuminates the shot.', ['the kitchen']).length, 0);
});

test('9.12 dry run E: readable eyes in a sentence that ends on the background are not background pressure; the optical layer sentence is not lift', () => {
  assert.equal(pressureOf('Its wide, gradual, soft neutral edge leaves her eyes readable beneath her brow and the kitchen broad and dim.', ['the kitchen']).length, 0);
  assert.equal(pressureOf('Behind her, the kitchen fills the background with unreadable soft shapes of its own colours.', ['the kitchen']).length, 0);
  assert.ok(pressureOf('Dark shelves stay subdued, their edges still readable.', ['the shelves']).length);
  assert.ok(pressureOf('Shelf edges remain faintly visible, with deep shadows between them.', ['the shelves']).length);
});

test('x162: "reads as" stays one clause; "their outlines" is not a person; a typed background result keeps only its background clauses', () => {
  assert.ok(pressureOf('The shelves read as faint bands.', ['the shelves']).length);
  assert.ok(pressureOf('Dark shelves stay subdued, their outlines remain visible.', ['the shelves']).length);
  assert.equal(pressureOf('Warm light keeps her eyes readable.', [], { target: 'background' }).length, 0);
});
