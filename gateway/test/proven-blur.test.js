import test from 'node:test';
import assert from 'node:assert/strict';
import { provenBlurCheck, PROVEN_WASH, PROVEN_NAMED } from '../src/crew.js';
import { WASH_FOCUS, NAMED_FOCUS } from '../src/shot-map.js';

const PLACE = (tag, what = 'the café', view = true) => `@${tag} is ${what}: it keeps its layout, materials and colours, but in this shot it is the out-of-focus background. Do not take its ${view ? 'camera viewpoint, composition, ' : ''}depth of field or edge sharpness; re-render it behind the focal plane.`;
const PIECE = (tag) => `@${tag} is the brick wall: it keeps its shape, materials and colours, but in this shot it is out of focus. Do not take its depth of field or edge sharpness; re-render it behind the focal plane.`;
const mapOf = (pb) => ({ check: { provenBlur: pb } });
const FOCUS = (tail, who = 'the woman') => `Aperture wide open, thin focus: ${who} is sharp, especially the eyes; everything behind ${who} ${tail}.`;

test('proven blur set: the KB wording equals the shot map\'s tested sentences', () => {
  assert.equal(PROVEN_WASH, WASH_FOCUS);
  assert.equal(PROVEN_NAMED, NAMED_FOCUS);
});

test('proven blur set: place line and wash sentence word for word pass; a list of the place\'s things asks for a rewrite (Denis 12.12)', () => {
  const map = mapOf({ focus: 'wash', pictures: [{ tag: 'image2', role: 'place' }], quiet: ['the shelves'] });
  const good = `References: @Image1 is the woman. ${PLACE('Image2')}\nFraming: ${FOCUS(WASH_FOCUS)}`;
  assert.deepEqual(provenBlurCheck(good, map), []);
  assert.deepEqual(provenBlurCheck(good.replace(/'/g, '’'), map), []);
  assert.equal(provenBlurCheck(good.replace('re-render it', 'render it'), map).length, 1);
  assert.match(provenBlurCheck(`${good}\nScene: shelves cross the back wall.`, map).join(' '), /listed \(the shelves\)/);
  assert.equal(provenBlurCheck('Camera: the background is soft.', map).length, 2);
});

test('proven blur set: the variants are checked per picture (view kept, light from this shot, a background piece, two pictures)', () => {
  const view = mapOf({ focus: null, pictures: [{ tag: 'image2', role: 'place', keepPictureView: true }], quiet: [] });
  assert.deepEqual(provenBlurCheck(PLACE('Image2', 'the café', false), view), []);
  assert.equal(provenBlurCheck(PLACE('Image2'), view).length, 1);
  const light = mapOf({ focus: null, pictures: [{ tag: 'image2', role: 'place', lightFromThisShot: true }], quiet: [] });
  assert.equal(provenBlurCheck(PLACE('Image2'), light).length, 1);
  assert.deepEqual(provenBlurCheck(`${PLACE('Image2')} Its light and time of day come from this shot.`, light), []);
  const two = mapOf({ focus: null, pictures: [{ tag: 'image2', role: 'place' }, { tag: 'image3', role: 'background-piece' }], quiet: [] });
  assert.deepEqual(provenBlurCheck(`${PLACE('Image2')}\n${PIECE('Image3')}`, two), []);
  assert.equal(provenBlurCheck(`@Image2 is the café: it keeps its layout.\n${PIECE('Image3')}`, two).length, 1, 'a valid later line does not cover a broken earlier one');
});

test('proven blur set: named things behind the subject take the named form, never "dissolves"', () => {
  const map = mapOf({ focus: 'named', pictures: [], quiet: [] });
  assert.deepEqual(provenBlurCheck(FOCUS(NAMED_FOCUS), map), []);
  assert.equal(provenBlurCheck(FOCUS(WASH_FOCUS), map).length, 2);
  assert.equal(provenBlurCheck(`Behind her, the painting ${NAMED_FOCUS}.`, map).length, 1, 'the shortened form is not the tested sentence (Gate 2e)');
});

test('proven blur set: the night background sentence is refused by day; names inside the proven sentences are not a list', () => {
  const map = mapOf({ focus: 'wash', pictures: [], quiet: ['the café', 'the counter (bar)'] });
  const day = `Style: Morning sunlight. Behind the woman the café falls darker than her face: its light fades from a warm patch into near-black edges.\nCamera: ${FOCUS(WASH_FOCUS)}`;
  const p = provenBlurCheck(day, map).join(' ');
  assert.match(p, /night background sentence/);
  assert.match(p, /listed \(the café\)/, 'the café outside the slots still counts as listed');
  assert.deepEqual(provenBlurCheck(`Camera: ${FOCUS(WASH_FOCUS)}`, map), []);
});

test('proven blur set: nothing asked when the shot has no strong blur', () => {
  assert.deepEqual(provenBlurCheck('anything', mapOf(null)), []);
  assert.deepEqual(provenBlurCheck('anything', { check: {} }), []);
});

test('proven blur set: one whole entry — nothing between the tag and "is", no unasked suffix, day from the scene fact (Codex x258)', () => {
  const map = mapOf({ focus: null, pictures: [{ tag: 'image2', role: 'place' }], quiet: [] });
  assert.equal(provenBlurCheck(`References: ${PLACE('Image2').replace('@Image2 is', '@Image2 reference is')}`, map).length, 1);
  assert.equal(provenBlurCheck(`References: ${PLACE('Image2')} Its light and time of day come from this shot.`, map).length, 1);
  assert.deepEqual(provenBlurCheck(`References: @Image1 is the woman. ${PLACE('Image2')}\nScene: x.`, map), []);
  assert.deepEqual(provenBlurCheck(`References:\n${PLACE('Image2')}\n@Image1 is the woman.`, map), []);
  const night = 'Behind the woman the café falls darker than her face: its light fades from a warm patch into near-black edges.';
  assert.equal(provenBlurCheck(`${night} Evening.`, mapOf({ focus: null, pictures: [], quiet: [], timeOfDay: 'late morning' })).length, 1);
  assert.deepEqual(provenBlurCheck(`${night} Sunlight from the street lamp.`, mapOf({ focus: null, pictures: [], quiet: [], timeOfDay: 'evening' })), []);
});
