// The Seedance knowledge base (Denis 11.12, Codex x237).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { searchSeedanceKb, loadKb } from '../src/seedance-kb/index.js';
import { TOPICS } from '../src/seedance-kb/topics.js';

test('KB: no Higgsfield source, every record has a known topic, status and locator', () => {
  const kb = loadKb();
  assert.ok(kb.records.length > 1000);
  for (const r of kb.records) {
    assert.doesNotMatch(`${r.source.file} ${r.text}`, /higgsfield|sources\/05|sources\/01b-|hf-pilot/i, r.id);
    assert.ok(r.status && r.source.locator, r.id);
    for (const t of r.topics) assert.ok(TOPICS.includes(t), `${r.id} ${t}`);
  }
  assert.ok(kb.records.some((r) => r.status === 'tested-ok') && kb.records.some((r) => r.status === 'tested-fail') && kb.records.some((r) => r.status === 'official'));
  assert.ok(fs.statSync(new URL('../src/seedance-kb/kb.json', import.meta.url)).size < 10 * 1024 * 1024);
});

test('KB search: tested wordings first, failures in their own lane with why, within the budget', () => {
  const r = searchSeedanceKb({ text: 'evening café, pendant lamps, a place picture, dark background but the café recognisable, a lamp shown in the frame', topics: ['background-darkness', 'place-from-picture', 'practical-in-frame', 'lamp-size-position'] });
  assert.ok(r.positive.length && r.avoid.length);
  assert.ok(r.positive.some((x) => x.status === 'tested-ok'));
  assert.ok(r.avoid.every((x) => x.status === 'tested-fail' && x.evidence?.length));
  assert.ok(r.positive.some((x) => x.status !== 'tested-ok'), 'official or community examples are not crowded out');
  assert.ok(JSON.stringify(r).length / 4 < 3800);
});
