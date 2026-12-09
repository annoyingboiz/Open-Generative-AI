import test from 'node:test';
import assert from 'node:assert/strict';
import { ATLAS, FAMILIES, pathsOf, edgeOf, pressureOf, accumulate, protectedClaims, buildLightBook, contributionEdge, EDGE_WORDS } from '../src/astra-light.js';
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
  const bulb = pathsOf({ id: 'light:b', family: 'compact-bare-emitter', sceneCoord: { bearing: 'axis-left', radius: 'near', elevation: 'high' } });
  assert.equal(bulb[0].edge, 'crisp');
  const win = pathsOf({ id: 'light:w', family: 'unfilled-opening', apertureSize: 'area', sceneCoord: { bearing: 'axis-right', radius: 'mid', elevation: 'level' } });
  assert.equal(win[0].edge, 'broad');
  assert.equal(pathsOf({ id: 'light:s', family: 'extended-sky-vault', coordMode: 'incoming-direction' })[0].edge, 'shadowless');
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
  assert.equal(contributionEdge({ kind: 'direct', emitterId: 'light:b' }, portrait), 'crisp');
  assert.equal(contributionEdge({ kind: 'creative-unseen', motivationEmitterId: 'light:w' }, portrait), 'broad');
  assert.equal(contributionEdge({ kind: 'bounce', emitterId: 'light:b' }, portrait), 'broad');
  assert.equal(contributionEdge({ kind: 'direct', emitterId: 'light:x' }, portrait), 'unresolved');
  assert.equal(EDGE_WORDS.unresolved, null);
});
