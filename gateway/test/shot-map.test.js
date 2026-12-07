import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveShotMap, normalizeCandidate, defocusShare, focusDistanceMm, levelOf, userOptics, shotMapApplies, ShotMapError, AUTO_FOCAL, hyperfocalMm } from '../src/shot-map.js';
import { createPromptAdapter } from '../src/prompt-adapter.js';

const LOOK = { on: true, camera: 'modern', lens: 'clean', aperture: 'f/1.4' };
const cafe = (over = {}) => ({
  mustKeep: { subject: ['The woman from @image1 wears a light linen shirt.'], action: ['She sips her coffee.'] },
  environment: { interiorExterior: 'interior', placeType: 'café', scale: 'medium-room', timeOfDay: { value: 'evening', source: 'user-text' } },
  frame: { shotSize: { value: 'waist', source: 'astra-inference' } },
  references: [{ tag: '@image2', role: 'place', contributes: ['layout', 'materials'] }],
  entities: [
    { id: 'woman', name: 'the woman', kind: 'person', layer: 'focus', visibility: 'required' },
    { id: 'table', name: 'the table edge', kind: 'prop', layer: 'foreground', visibility: 'required', depthRangeM: [0.6, 1.0] },
    { id: 'shelves', name: 'the wall shelves', kind: 'architecture', layer: 'middle', visibility: 'allowed' },
    { id: 'pendant', name: 'pendant lamp', kind: 'light-emitter', layer: 'far', visibility: 'allowed', screenRegion: 'upper-right', size: 'small', anchor: 'over the counter' },
    { id: 'window', name: 'the arched window', kind: 'architecture', layer: 'near', visibility: 'allowed', screenRegion: 'left', size: 'area' },
  ],
  focus: { mode: 'fixed', targetIds: ['woman'] },
  lights: [{ id: 'l1', type: 'pendant lamp', emitterEntityId: 'pendant', anchor: 'over the counter', illumination: { targetIds: ['woman'], directionInFrame: 'from behind her at upper frame right', hardness: 'soft', colour: 'warm', visibleEffects: ['a warm edge along her hair'] } }],
  ...over,
});
const ent = (r, id) => r.debug.entities.find((e) => e.id === id);

test('thin lens: in front of and behind the focus, zero at the focus, the known café numbers', () => {
  const F = focusDistanceMm({ f: 35, fieldH: 1.0 });
  assert.ok(Math.abs(F - 1493) < 2);
  assert.equal(defocusShare({ f: 35, n: 1.4, F, z: F }), 0);
  // 35 mm waist-up f/1.4, 3 m behind: 1.11 % (12.32 physics table); a branch 0.3 m from the lens: dissolved.
  assert.ok(Math.abs(defocusShare({ f: 35, n: 1.4, F, z: F + 3000 }) - 1.11) < 0.02);
  assert.equal(levelOf(defocusShare({ f: 35, n: 1.4, F, z: 300 })), 'dissolved');
  assert.ok(defocusShare({ f: 35, n: 1.4, F, z: 700 }) > defocusShare({ f: 35, n: 1.4, F, z: F + 700 }), 'the same distance in front blurs more than behind');
  // Wide street, 18 mm f/8, far buildings: sharp.
  const Fs = focusDistanceMm({ f: 18, fieldH: 2.0 });
  assert.equal(levelOf(defocusShare({ f: 18, n: 8, F: Fs, z: Fs + 20000 })), 'sharp');
  assert.ok(hyperfocalMm({ f: 18, n: 8 }) < 2000);
});

test('the café: foreground and every background layer get their own level; the lamp is a disc and still lights her', () => {
  const r = resolveShotMap(cafe(), { look: LOOK, userText: 'Evening café, she sips coffee. @image1 @image2' });
  assert.equal(r.status, 'resolved');
  assert.equal(r.debug.f, AUTO_FOCAL.waist, 'Auto focal by shot size');
  assert.equal(ent(r, 'table').level, 'dissolved');
  assert.equal(ent(r, 'shelves').level, 'soft');
  assert.equal(ent(r, 'shelves').request, 'strong', 'Seedance is asked one step stronger');
  assert.equal(ent(r, 'window').level, 'slight');
  const wv = r.writerView;
  assert.equal(wv.layers[0].where, 'in front of the focus, between it and the camera');
  assert.deepEqual(wv.visibleEmitters.map((e) => e.looks), ['a large soft glowing disc']);
  assert.match(wv.illumination[0].from, /pendant lamp \(in frame\)/);
  assert.match(wv.focus.sentence, /^Aperture wide open, thin focus: the woman is sharp/);
  assert.doesNotMatch(JSON.stringify(wv), /over the counter|\d+(?:\.\d+)? ?(?:mm|m\b|%)|f\/\d/, 'no room anchors and no numbers reach the writer');
  const place = wv.references.find((x) => x.role === 'place');
  assert.ok(place.excludes.includes('its camera angle') && place.excludes.includes('its light and time of day'));
  assert.equal(r.sceneMap.lights[0].anchor, 'over the counter', 'the scene map keeps where the lamp is');
});

test('an off-frame source is named by its direction only, and still lights the subject', () => {
  const c = cafe();
  c.entities.find((e) => e.id === 'pendant').visibility = 'off-frame-required';
  const r = resolveShotMap(c, { look: LOOK, userText: 'Evening café.' });
  assert.equal(r.writerView.visibleEmitters.length, 0);
  assert.match(r.writerView.illumination[0].from, /out of frame — name it only by its direction/);
  // "allowed" without a place in the frame: out of frame too (never "visible where possible").
  const c2 = cafe();
  c2.entities.find((e) => e.id === 'pendant').screenRegion = null;
  assert.equal(resolveShotMap(c2, { look: LOOK, userText: '' }).writerView.visibleEmitters.length, 0);
});

test('a window is a soft bright area, not a disc', () => {
  const c = cafe();
  c.entities.push({ id: 'win2', name: 'the bright window', kind: 'light-emitter', layer: 'far', visibility: 'required', screenRegion: 'left', size: 'area' });
  c.lights.push({ id: 'l2', type: 'window', emitterEntityId: 'win2', illumination: { targetIds: ['woman'], directionInFrame: 'from frame left' } });
  const r = resolveShotMap(c, { look: LOOK, userText: '' });
  assert.match(r.writerView.visibleEmitters.find((e) => e.name === 'the bright window').looks, /area|patch/);
});

test('the author wins: shot size, focal length and aperture in the text over the panel, with a conflict note', () => {
  const r = resolveShotMap(cafe(), { look: { ...LOOK, shot: 'full', focal: 24, aperture: 'f/8' }, userText: 'Medium shot, 85mm, f/1.4, she sips coffee.' });
  assert.equal(r.debug.shot, 'waist');
  assert.equal(r.debug.f, 85);
  assert.equal(r.debug.n, 1.4);
  assert.deepEqual(r.conflicts.map((c) => c.id).sort(), ['aperture', 'focal', 'shot-size']);
  assert.deepEqual(userOptics('a 50 mm portrait at f/2.8'), { focal: 50, aperture: { f: 'f/2.8', n: 2.8, text: 'shallow depth of field, subject isolated' } });
  assert.deepEqual(userOptics('no numbers here'), { focal: null, aperture: null });
});

test('deep focus: the author asks for it over a wide aperture (conflict); Astra cannot impose it on an author who asks for blur', () => {
  const r = resolveShotMap(cafe(), { look: LOOK, userText: 'Everything sharp, deep focus.' });
  assert.equal(r.writerView.focus.mode, 'deep');
  assert.ok(r.debug.entities.every((e) => e.level === 'sharp'));
  assert.match(r.writerView.focus.sentence, /^Deep focus: .* all stay sharp\.$/);
  assert.ok(r.conflicts.some((c) => c.id === 'deep-vs-aperture'));
  const guess = resolveShotMap(cafe({ focus: { mode: 'deep', source: 'astra-inference', targetIds: ['woman'] } }), { look: LOOK, userText: 'Blurred background, she sips coffee.' });
  assert.equal(guess.writerView.focus.mode, 'fixed');
});

test('focus on something else: the subject in front goes soft', () => {
  const c = cafe({ focus: { mode: 'fixed', targetIds: ['shelves'] } });
  c.entities.find((e) => e.id === 'woman').layer = 'foreground';
  c.entities.find((e) => e.id === 'woman').depthRangeM = [1.0, 1.2];
  c.entities.find((e) => e.id === 'shelves').layer = 'focus';
  c.frame.fieldHeightM = 1.5;
  const r = resolveShotMap(c, { look: LOOK, userText: '' });
  assert.equal(ent(r, 'shelves').level, 'sharp');
  assert.notEqual(ent(r, 'woman').level, 'sharp');
});

test('no aperture: no blur words; rack focus falls back to fixed with a warning', () => {
  const r = resolveShotMap(cafe(), { look: { on: true, camera: 'modern' }, userText: '' });
  assert.equal(r.writerView.focus.sentence, null);
  assert.ok(r.writerView.layers.every((l) => l.looks === null));
  const rk = resolveShotMap(cafe({ focus: { mode: 'rack', targetIds: ['woman'] } }), { look: LOOK, userText: '' });
  assert.ok(rk.warnings.some((w) => w.id === 'focus-mode'));
});

test('a broken candidate is refused (the adapter then falls back)', () => {
  assert.throws(() => normalizeCandidate(null), ShotMapError);
  assert.throws(() => normalizeCandidate({ entities: [] }), ShotMapError);
  assert.throws(() => normalizeCandidate({ entities: [{ id: 'a', layer: 'nowhere' }] }), ShotMapError);
  assert.throws(() => normalizeCandidate({ entities: [{ id: 'a', layer: 'focus' }, { id: 'a', layer: 'far' }] }), ShotMapError);
  assert.throws(() => normalizeCandidate({ entities: [{ id: 'a', layer: 'focus' }], focus: { mode: 'fixed', targetIds: ['zzz'] } }), ShotMapError);
});

test('Phase 1 gate: Seedance video, a direction, plain text, one static shot', () => {
  const base = { family: 'seedance', kind: 'video', direction: 'cinematic-trial', json: false, mode: 'reference', text: 'She sips coffee.' };
  assert.equal(shotMapApplies(base), true);
  assert.equal(shotMapApplies({ ...base, family: 'kling' }), false);
  assert.equal(shotMapApplies({ ...base, direction: null }), false, 'the studio sends no direction yet: live studio unchanged');
  assert.equal(shotMapApplies({ ...base, json: true }), false);
  assert.equal(shotMapApplies({ ...base, text: 'Rack focus from the cup to her face.' }), false);
  assert.equal(shotMapApplies({ ...base, text: 'Slow dolly in on her.' }), false);
});

function fakeLlm(answers) {
  const calls = [];
  return { calls, async chat(user, body) { calls.push(body); const a = answers[Math.min(calls.length - 1, answers.length - 1)]; return { text: typeof a === 'function' ? a(body) : a, model: 'chatgpt:test', costUsd: 0, ms: 10 }; } };
}
const BODY = { prompt: 'Evening café, she sips coffee. @image1 @image2', model: { family: 'dz-seedance-2.5', kind: 'video' }, direction: 'cinematic-trial', look: LOOK, context: { mode: 'reference', tags: [{ tag: 'image1', label: 'the woman' }, { tag: 'image2', label: 'the café' }] } };

test('adapter: two passes — map, then a prompt written from the writer view only', async () => {
  const llm = fakeLlm([JSON.stringify(cafe()), JSON.stringify({ prompt: 'Subject: The woman from @image1.\nReferences: @image2 is the place.\nFraming: Waist-up.', changes: ['map'] })]);
  const a = createPromptAdapter({ llm });
  const r = await a.adapt({ id: 1 }, BODY);
  assert.equal(llm.calls.length, 2);
  assert.equal(llm.calls[0].purpose, 'adapt-shot-map');
  assert.match(llm.calls[0].system, /Return only a JSON shot map/);
  assert.match(llm.calls[0].system, /DIRECTOR LAYER/, 'pass 1 chooses the light with the director layer');
  assert.match(llm.calls[1].system, /resolved SHOT MAP/);
  assert.match(llm.calls[1].prompt, /^SHOT MAP \(data\):/);
  assert.doesNotMatch(llm.calls[1].prompt, /Evening café, she sips coffee/, 'pass 2 never sees the raw prompt');
  assert.equal(llm.calls[1].images, undefined);
  assert.equal(r.optics.shot_map, 'resolved');
  assert.equal(r.shotMap.status, 'resolved');
  assert.deepEqual(r.lostTags, []);
});

test('adapter: a broken map falls back to the one-pass path; outside the gate there is one call', async () => {
  let llm = fakeLlm(['not json at all', JSON.stringify({ prompt: 'Subject: The woman from @image1. References: @image2 is the place.', changes: [] })]);
  let a = createPromptAdapter({ llm });
  let r = await a.adapt({ id: 1 }, BODY);
  assert.equal(llm.calls.length, 2);
  assert.equal(r.shotMap.status, 'legacy-fallback');
  assert.notEqual(r.optics?.shot_map, 'resolved');
  llm = fakeLlm([JSON.stringify({ prompt: 'Subject: The woman from @image1. @image2', changes: [] })]);
  a = createPromptAdapter({ llm });
  r = await a.adapt({ id: 1 }, { ...BODY, direction: undefined });
  assert.equal(llm.calls.length, 1);
  assert.equal(r.shotMap, undefined);
});

test('adapter: a dropped @tag reruns pass 2 only, on the same map', async () => {
  const llm = fakeLlm([JSON.stringify(cafe()), JSON.stringify({ prompt: 'Subject: The woman.', changes: [] }), JSON.stringify({ prompt: 'Subject: The woman from @image1. @image2 is the place.', changes: [] })]);
  const a = createPromptAdapter({ llm });
  const r = await a.adapt({ id: 1 }, BODY);
  assert.equal(llm.calls.length, 3);
  assert.equal(llm.calls[2].purpose, 'adapt-prompt');
  assert.match(llm.calls[2].prompt, /keep them all: @image1, @image2/);
  assert.deepEqual(r.lostTags, []);
});

test('render: a prompt written from a shot map gets no engine focus on top; the old directed path still does', async () => {
  const { renderLook } = await import('../src/look.js');
  const { loadMemos } = await import('../src/prompt-adapter.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const p = 'Subject: The woman from @image1.\nFraming: Waist-up shot. Top edge of the frame just above the head, bottom edge at the waist. Deep focus: the table, the woman and the shelves all stay sharp.';
  const mapped = renderLook(p, LOOK, { kind: 'video', memo, directed: 'map' });
  assert.doesNotMatch(mapped, /thin focus|everything behind/);
  const old = renderLook(p.replace('Deep focus: the table, the woman and the shelves all stay sharp.', ''), LOOK, { kind: 'video', memo, directed: true });
  assert.match(old, /Aperture wide open, thin focus/);
});
