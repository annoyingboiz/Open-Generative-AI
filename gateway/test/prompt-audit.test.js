import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditAdditions } from '../src/prompt-audit.js';

test('additions audit: flags lights, haze and people the scene does not have; accepts what it implies', () => {
  const author = 'A woman reads a letter at night. Light: the only light is the small bedside lamp.';
  const scene = 'Bedroom at night; the lamp at frame right is the only light.';
  const final = 'Everything behind dissolves into soft blurry shapes and lights into large glowing discs. The lamp is the only light, no other lights anywhere in the frame. A faint haze hangs in the air. A man stands in the doorway.';
  const terms = auditAdditions({ author, scene, final }).map((x) => x.term);
  assert.ok(terms.includes('glowing disc') && terms.includes('haze') && terms.includes('man'), terms.join(','));
  assert.ok(!terms.includes('lamp'));
  const candles = auditAdditions({ author: 'the only light is the candles on the table', scene: '', final: 'Their warm flicker lights the side of her face nearest the flames.' });
  assert.deepEqual(candles, []);
});
