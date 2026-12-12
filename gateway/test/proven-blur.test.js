import test from 'node:test';
import assert from 'node:assert/strict';
import { provenBlurCheck } from '../src/crew.js';
import { WASH_FOCUS, NAMED_FOCUS } from '../src/shot-map.js';

const place = '@Image2 is the café: it keeps its layout, materials and colours, but in this shot it is the out-of-focus background. Do not take its camera viewpoint, composition, depth of field or edge sharpness; re-render it behind the focal plane.';

test('proven blur set: the place line and the wash sentence word for word pass; a list of the place\'s things asks for a rewrite (Denis 12.12)', () => {
  const map = { check: { provenBlur: { focus: 'wash', pictures: [{ tag: 'image2', role: 'place' }], quiet: ['the shelves'] } } };
  const good = `References: @Image1 is the woman. ${place}\nCamera: Behind her, the café ${WASH_FOCUS}.`;
  assert.deepEqual(provenBlurCheck(good, map), []);
  assert.equal(provenBlurCheck(good.replace('re-render it', 'render it'), map).length, 1);
  assert.match(provenBlurCheck(`${good}\nScene: shelves cross the back wall.`, map).join(' '), /listed \(the shelves\)/);
  assert.equal(provenBlurCheck('Camera: the background is soft.', map).length, 2);
});

test('proven blur set: named things behind the subject take the named form, never "dissolves"', () => {
  const map = { check: { provenBlur: { focus: 'named', pictures: [], quiet: [] } } };
  assert.deepEqual(provenBlurCheck(`Camera: Behind her, the painting ${NAMED_FOCUS}.`, map), []);
  assert.equal(provenBlurCheck(`Camera: Behind her, the painting ${WASH_FOCUS}.`, map).length, 2);
});

test('proven blur set: nothing asked when the shot has no strong blur', () => {
  assert.deepEqual(provenBlurCheck('anything', { check: { provenBlur: null } }), []);
  assert.deepEqual(provenBlurCheck('anything', { check: {} }), []);
});
