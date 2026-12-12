import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { packVectors, unpackVectors, makeTokenizer } from '../src/seedance-kb/embed.js';

test('KB vectors: int8 packing keeps cosine', () => {
  const a = Float32Array.from({ length: 384 }, (_, i) => Math.sin(i)); const n = Math.hypot(...a); for (let i = 0; i < 384; i++) a[i] /= n;
  const b = Float32Array.from(a, (x, i) => (i % 2 ? x : -x));
  const u = unpackVectors(packVectors([a, b]));
  assert.ok(Math.abs(u.cos(a, 0) - 1) < 0.01);
  const exact = a.reduce((s, x, i) => s + x * b[i], 0);
  assert.ok(Math.abs(u.cos(a, 1) - exact) < 0.02);
});

test('KB tokenizer: BERT uncased basics (lowercase, accents, punctuation, CJK, word pieces)', () => {
  const vocab = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', 'cafe', '##s', 'own', 'lamp', ',', '灯', '光', '→'].join('\n');
  const t = makeTokenizer(vocab);
  assert.deepEqual(t('Café’s OWN lamps, 灯光'), [2, 4, 1, 1, 6, 7, 5, 8, 9, 10, 3]);
});

test('KB live findings: read from the data file without a rebuild, ignored when broken', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbov-'));
  const f = path.join(dir, 'f.json');
  process.env.KB_FINDINGS = f;
  const { searchSeedanceKb } = await import('../src/seedance-kb/index.js');
  fs.writeFileSync(f, JSON.stringify({ records: [{ text: 'The zorblaxian olive oil bottle stands square to the camera on the wooden counter.', status: 'ok', purpose: 'product facing camera', topics: ['framing-shot-size'], evidence: 'test' }] }));
  const r = searchSeedanceKb({ text: 'zorblaxian olive oil bottle wooden counter camera', qvec: new Float32Array(384).fill(0.05), topics: ['framing-shot-size'] });
  const liveId = r.positive.find((x) => /zorblaxian/.test(x.text))?.id;
  assert.ok(liveId?.startsWith('sd25:test:'), 'a word only the live findings have does not break the scores (Codex x252)');
  assert.ok(r.positive.some((x) => !x.id.startsWith('sd25:test:')));
  fs.writeFileSync(f, '{broken'); const t = Date.now() + 5000; fs.utimesSync(f, t / 1000, t / 1000);
  const r2 = searchSeedanceKb({ text: 'olive oil bottle wooden counter camera', topics: ['framing-shot-size'] });
  assert.ok(!r2.positive.some((x) => x.id === liveId), 'a broken findings file drops the live records (built test records stay)');
  delete process.env.KB_FINDINGS;
});
