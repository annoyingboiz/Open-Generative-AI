import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { createTraceStore, splitSentences, attribute, sendTimeAdditions } from '../src/astra-trace.js';

const tmpDb = () => {
  const db = openDatabase(fs.mkdtempSync(path.join(os.tmpdir(), 'trace-')));
  db.prepare("INSERT INTO users (id, username, display_name, pw_hash, created_at) VALUES (1, 'u', 'U', 'x', 1)").run();
  return db;
};

test('sentences keep exact spans; block labels stay with their sentence', () => {
  const p = 'Subject: The woman from @Image1. She smiles.\nStyle: Warm light. Deep blacks anchor the room.';
  for (const s of splitSentences(p)) assert.equal(p.slice(s.start, s.end), s.text);
  assert.deepEqual(splitSentences(p).map((s) => s.block), ['Subject', null, 'Style', null]);
});

test('attribution: exact protected sentences belong to code; light results to C1 with their source; the rest is the writer', () => {
  const wv = { lightPlan: { guard: 'Only the lamps may glow in the frame; no other light source is visible in the frame.' }, lightingResults: [{ results: ['Her cheek catches warm light from above.'] }] };
  const prompt = 'Framing: Only the lamps may glow in the frame; no other light source is visible in the frame. Style: Warm light catches her cheek from above. Her coat is green.';
  const a = attribute(prompt, { writerView: wv, retained: [{ id: 'c1', kind: 'direct', emitterId: 'light:x' }], contributions: [{ id: 'c1', role: 'key', hardness: 'soft' }] });
  const [g, l, own] = a.sentences;
  assert.equal(g.method, 'exact'); assert.equal(g.renderedBy, 'code:light-scheme');
  assert.equal(l.sources[0].owner, 'C1'); assert.equal(l.sources[0].detail.emitterId, 'light:x'); assert.equal(l.sources[0].detail.hardness, 'soft');
  assert.equal(own.method, 'writer-own');
  assert.deepEqual(a.coverage, { sentences: 3, linked: 2, writerOwn: 1 });
});

test('store: a trace is read only by its owner; a clip link records what was added at send time', () => {
  const db = tmpDb();
  const store = createTraceStore(db);
  store.save(1, { schema: 'astra-trace/1', runId: 'r1', requestId: 'r1', createdAt: 1, status: 'resolved', passes: [], prompt: { reviewed: 'A. B.', reviewedHash: 'h' } });
  assert.ok(store.exists(1, 'r1'));
  assert.equal(store.get(2, 'r1'), null);
  assert.ok(store.link(1, 'r1', 'gen_1', 'A. B.', 'A. B. Frame the shot exactly.'));
  assert.equal(store.link(1, 'nope', 'gen_2', '', ''), false);
  const t = store.get(1, 'r1');
  assert.equal(t.links[0].generationId, 'gen_1');
  assert.deepEqual(t.links[0].sendAdded.map((x) => x.text), ['Frame the shot exactly.']);
  assert.equal(store.ofGeneration('gen_1'), 'r1');
  assert.deepEqual(sendTimeAdditions('A.', 'A.'), []);
});

test('attribution: a paraphrased light result is traced to its contribution through the composite field; the colour line to the colourist', () => {
  const wv = { lightingResults: [
    { direction: 'from frame right, high above', hardness: 'hard', colour: 'warm white', results: ['Her frame-right cheekbone brightens; a short shadow shapes her nose.'] },
    { direction: 'from behind and to frame right of the subject, high above', hardness: 'soft', colour: 'warm white', results: ['Shelf tops pick up faint warmth; the gaps stay dark.'] },
  ], colour: { palette: ['brown', 'cream'], contrast: 'Moderate contrast keeps the shift across her cheeks gentle but distinct.' }, style: { parameters: { colour: 'warm amber highlights, natural skin' } } };
  const p = 'Style: Soft warm white from high rear right barely warms the dark shelves. Brown and cream, moderate contrast, natural skin, amber highlights, no haze.';
  const a = attribute(p, { writerView: wv, retained: [{ id: 'c1', emitterId: 'light:a' }, { id: 'c2', emitterId: 'light:b' }], contributions: [{ id: 'c2', role: 'practical-accent', hardness: 'soft' }] });
  assert.equal(a.sentences[0].sources[0].path, 'writerView.lightingResults[1]');
  assert.equal(a.sentences[0].sources[0].detail.emitterId, 'light:b');
  assert.equal(a.sentences[1].sources[0].owner, 'C4');
});
