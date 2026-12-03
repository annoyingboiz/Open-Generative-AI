// Seedance 2.5 extras from its own docs (handoff 22, catalog/seedance.js): frames inside the
// references, a video endpoint that edits or extends, the same video endpoint at Atlas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildApimartVariants, buildAtlasVariant, toProviderBody, BodyError } from '../src/catalog/build.js';
import { seedance25Extras } from '../src/catalog/seedance.js';

const require = createRequire(import.meta.url);
const OVERRIDES = require('../src/catalog/apimart-overrides.json');

const apimart = () => seedance25Extras(buildApimartVariants({ id: 'seedance-2.5', capability_tags: [] }, OVERRIDES['seedance-2.5'], null));
const byKey = (list, end) => list.find((v) => v.key.endsWith(end));

// A trimmed Atlas schema with the fields Seedance 2.5 reference-to-video has.
const atlasSchema = { components: { schemas: { Input: { required: ['prompt'], properties: {
  model: { type: 'string' },
  prompt: { type: 'string', description: 'Cite reference inputs in submission order with @-syntax: @Image1, @Video1, @Audio1, etc.' },
  reference_images: { type: 'array', maxItems: 30, items: { type: 'string', format: 'uri' }, description: 'Reference image URLs' },
  reference_videos: { type: 'array', maxItems: 10, items: { type: 'string', format: 'uri' }, description: 'Reference video URLs' },
  reference_audios: { type: 'array', maxItems: 10, items: { type: 'string', format: 'uri' }, description: 'Reference audio URLs' },
  duration: { type: 'integer', default: 5, enum: [-1, 4, 5, 6, 10, 30] },
  resolution: { type: 'string', default: '720p', enum: ['480p', '720p', '1080p'] },
  ratio: { type: 'string', default: 'adaptive', enum: ['16:9', '9:16', 'adaptive'] },
  omni_reference_task_type: { type: 'string', enum: ['auto', 'reference', 'edit', 'extend'] },
  generate_audio: { type: 'boolean', default: true },
  draft: { type: 'boolean', default: false },
} } } } };
const atlas = () => seedance25Extras([buildAtlasVariant({ model: 'bytedance/seedance-2.5/reference-to-video', type: 'Video', categories: ['IMAGE-TO-VIDEO'], displayName: 'Seedance 2.5' }, atlasSchema)].filter(Boolean));

test('APIMart references endpoint: frames go first in the picture list, within 30 pictures', () => {
  const ref = byKey(apimart(), '?m=reference');
  assert.ok(ref.model.dzFramesAsRefs);
  for (const f of ['first_frame', 'middle_frames', 'last_frame']) assert.equal(ref.model.inputs[f].field, 'image');
  const out = toProviderBody(ref, { prompt: 'p', first_frame: 's.jpg', middle_frames: ['m1.jpg', 'm2.jpg'], last_frame: 'e.jpg', image_urls: ['r1.jpg'] });
  assert.deepEqual(out.image_urls, ['s.jpg', 'm1.jpg', 'm2.jpg', 'e.jpg', 'r1.jpg']);
  assert.equal(out.first_frame, undefined); assert.equal(out.last_frame, undefined);
  assert.equal(out.omni_reference_task_type, 'reference');
  // Without frames nothing changes.
  assert.deepEqual(toProviderBody(ref, { prompt: 'p', image_urls: ['r1.jpg'] }).image_urls, ['r1.jpg']);
  assert.throws(() => toProviderBody(ref, { prompt: 'p', first_frame: 's.jpg', image_urls: Array.from({ length: 30 }, (_, i) => `r${i}.jpg`) }), (e) => e instanceof BodyError && /30 pictures in total/.test(e.message));
});

test('APIMart video endpoint: edit keeps length and ratio, extend keeps your duration', () => {
  const v2v = byKey(apimart(), '?m=v2v');
  assert.deepEqual(v2v.model.inputs.omni_reference_task_type.enum, ['edit', 'extend']);
  const edit = toProviderBody(v2v, { prompt: 'remove the hat', video_urls: ['v.mp4'], duration: 8 });
  assert.equal(edit.omni_reference_task_type, 'edit'); assert.equal(edit.duration, -1); assert.equal(edit.size, 'adaptive');
  const ext = toProviderBody(v2v, { prompt: 'continue the story', video_urls: ['v.mp4'], omni_reference_task_type: 'extend', duration: 6 });
  assert.equal(ext.omni_reference_task_type, 'extend'); assert.equal(ext.duration, 6); assert.equal(ext.size, 'adaptive');
  assert.throws(() => toProviderBody(v2v, { prompt: 'x', video_urls: ['v.mp4'], omni_reference_task_type: 'extend', duration: 2 }), /4 to 30/);
  assert.throws(() => toProviderBody(v2v, { prompt: 'x', omni_reference_task_type: 'extend' }), /video to extend/);
  assert.throws(() => toProviderBody(v2v, { prompt: 'x', video_urls: ['v.mp4'], omni_reference_task_type: 'auto' }), /Edit or Extend/);
});

test('Atlas: reference-to-video gets frames, and a video endpoint that sends the video as the one reference video', () => {
  const list = atlas();
  const r2v = list.find((v) => !v.key.includes('?m='));
  const v2v = byKey(list, '?m=v2v');
  assert.ok(r2v.model.dzFramesAsRefs);
  assert.equal(r2v.model.inputs.omni_reference_task_type, undefined, 'task hint left on auto');
  assert.equal(r2v.model.inputs.draft, undefined, 'draft hidden: no complete step yet');
  const out = toProviderBody(r2v, { prompt: 'p', first_frame: 's.jpg', reference_images: ['r1.jpg'], omni_reference_task_type: 'edit', draft: true });
  assert.deepEqual(out.reference_images, ['s.jpg', 'r1.jpg']);
  assert.equal(out.omni_reference_task_type, undefined); assert.equal(out.draft, undefined);
  assert.equal(v2v.mode, 'v2v'); assert.equal(v2v.model.inputs.source_video.field, 'video');
  const e = toProviderBody(v2v, { prompt: 'replace the car', source_video: 'v.mp4', reference_images: ['car.jpg'], aspect_ratio: '16:9', duration: 9 });
  assert.deepEqual(e.reference_videos, ['v.mp4']); assert.equal(e.source_video, undefined);
  assert.equal(e.ratio, 'adaptive'); assert.equal(e.duration, -1); assert.equal(e.omni_reference_task_type, 'edit');
});

test('studio: frames are images 1…k, references follow, and the first line names the frames', async () => {
  const { promptTags, translateTags, framesLead, withLead } = await import('../../packages/studio/src/dzCreate.js');
  const syntax = { image: (n) => `@Image${n}`, video: (n) => `@Video${n}`, audio: (n) => `@Audio${n}` };
  const variant = { model: { dzFramesAsRefs: true }, media: { first: {}, middle: {}, last: {}, reference: {} } };
  const att = { first: [{ url: 's' }], middle: [{ url: 'm' }], last: [{ url: 'e' }], reference: [{ url: 'r' }] };
  const tags = promptTags({ attached: att, syntax, variant });
  const to = Object.fromEntries(tags.map((t) => [t.tag, t.to]));
  assert.deepEqual(to, { start: '@Image1', mid1: '@Image2', end: '@Image3', img1: '@Image4' });
  assert.equal(framesLead(tags, variant), 'Use @Image1 through @Image3 as keyframes in this order.');
  assert.equal(translateTags('@img1 walks in.', tags), '@Image4 walks in.');
  const se = promptTags({ attached: { first: [{ url: 's' }], last: [{ url: 'e' }], reference: [{ url: 'r' }] }, syntax, variant });
  assert.match(framesLead(se, variant), /^@Image1 is the first frame\. @Image2 is the last frame\. Do not change/);
  const s = promptTags({ attached: { first: [{ url: 's' }], reference: [{ url: 'r' }] }, syntax, variant });
  assert.match(framesLead(s, variant), /^@Image1 is the first frame\. It defines the opening composition/);
  // Not this endpoint, or no frames: nothing.
  assert.equal(framesLead(tags, { model: {} }), '');
  assert.equal(framesLead(promptTags({ attached: { reference: [{ url: 'r' }] }, syntax, variant }), variant), '');
  // The line goes first: plain text as a line, JSON as its first key.
  assert.equal(withLead('She walks.', 'LEAD'), 'LEAD\nShe walks.');
  assert.deepEqual(Object.keys(JSON.parse(withLead('{"subject":"woman"}', 'LEAD'))), ['frames', 'subject']);
  assert.equal(withLead('{broken', 'LEAD'), '{broken');
});

test('review x76: elements after frames, one shared picture limit, frames line stays first, draft only off for Seedance', async () => {
  const { promptTags, planAttachments } = await import('../../packages/studio/src/dzCreate.js');
  const { renderLook, cleanLook } = await import('../src/look.js');
  const { loadMemos } = await import('../src/prompt-adapter.js');
  const syntax = { image: (n) => `@Image${n}`, video: (n) => `@Video${n}`, audio: (n) => `@Audio${n}` };
  const variant = { model: { dzFramesAsRefs: true, dzPictureMax: 3, required: [], inputs: {} }, media: { first: { max: 1 }, middle: { max: 1 }, last: { max: 1 }, reference: { max: 3 } } };
  // An element's picture travels with the references: after the frames too.
  const el = { id: 'e1', name: 'Anna', images: ['anna.jpg'] };
  const tags = promptTags({ attached: { first: [{ url: 's' }], reference: [{ url: 'anna.jpg', element: 'e1' }, { url: 'r' }] }, syntax, elements: [el], variant });
  assert.equal(tags.find((t) => t.kind === 'element').to, '@Image2');
  assert.equal(tags.find((t) => t.kind === 'file' && t.role === 'reference').to, '@Image3');
  // Shared limit: start + end leave one picture; the second is off, with the shared reason.
  const entry = { familyName: 'Seedance 2.5', variants: [variant] };
  const plan = planAttachments(entry, { first: [{ url: 's' }], last: [{ url: 'e' }], reference: [{ url: 'r1' }, { url: 'r2' }] });
  assert.deepEqual(plan.sent.reference.map((f) => f.url), ['r1']);
  assert.equal(plan.off.length, 1); assert.equal(plan.off[0].url, 'r2');
  assert.match(plan.off[0].reason.text, /3 pictures in all, frames included/);
  // Phone from a start frame moves CAMERA up, but never above the frames line.
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const look = cleanLook({ on: true, camera: 'phone' });
  const text = renderLook('@Image1 is the first frame. It defines the opening composition.\nShe smiles.', look, { kind: 'video', memo: memos.seedance, framed: true, keepFirstLine: true });
  assert.match(text, /^@Image1 is the first frame\..*\n\nCAMERA Handheld\./);
  const json = JSON.parse(renderLook('{"frames":"@Image1 is the first frame.","action":"She smiles."}', look, { kind: 'video', memo: memos.seedance, framed: true, keepFirstLine: true }));
  assert.deepEqual(Object.keys(json).slice(0, 2), ['frames', 'camera']);
  // Without the flag the old order holds.
  assert.match(renderLook('She smiles.', look, { kind: 'video', memo: memos.seedance, framed: true }), /^CAMERA Handheld\./);
  // Draft stays on any other Atlas model.
  const other = buildAtlasVariant({ model: 'vendor/some-video/text-to-video', type: 'Video', categories: ['TEXT-TO-VIDEO'], displayName: 'X' }, atlasSchema);
  assert.ok(seedance25Extras([other])[0].model.inputs.draft, 'draft kept outside Seedance 2.5');
});

test('review x77: element pictures fit the shared limit after the frames', async () => {
  const { mergeElements } = await import('../../packages/studio/src/dzCreate.js');
  const variant = { model: { dzFramesAsRefs: true, dzPictureMax: 3, inputs: {} }, media: { first: { max: 1 }, last: { max: 1 }, reference: { max: 3 } } };
  const entry = { familyName: 'Seedance 2.5', variants: [variant], slots: [{ role: 'first', max: 1 }, { role: 'last', max: 1 }, { role: 'reference', max: 3 }] };
  const m = mergeElements(entry, { first: [{ url: 's' }], last: [{ url: 'e' }], reference: [{ url: 'r' }] }, [{ id: 'e1', name: 'Anna', images: ['a.jpg'] }]);
  assert.equal((m.attached.reference || []).length, 1, 'no room left: the element is not added');
  assert.deepEqual(m.trimmed.dropped, ['Anna']);
});
