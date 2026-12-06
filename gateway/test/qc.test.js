import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIssues } from '../src/qc.js';
import { blackBorders } from '../src/media.js';

test('defect check: the model answer is read safely (6.12)', () => {
  assert.deepEqual(parseIssues('{"issues":[]}'), []);
  assert.deepEqual(parseIssues('```json\n{"issues":[{"kind":"extra-limb","frame":2,"note":"a hand from the right"}]}\n```'), [{ kind: 'extra-limb', frame: 2, note: 'a hand from the right' }]);
  assert.equal(parseIssues('looks fine'), null, 'no JSON → no result (never "clean" by mistake)');
  assert.equal(parseIssues('{"issues":[{"kind":"hack","frame":9}]}')[0].kind, 'other');
});

test('black edges by numbers: bars, a round frame, a clean picture (6.12)', () => {
  const w = 120; const h = 68;
  const img = (fn) => { const b = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const v = fn(x, y); b.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3); } return b; };
  assert.deepEqual(blackBorders(img(() => 120), w, h), { top: 0, bottom: 0, left: 0, right: 0, corners: 0 });
  const bars = blackBorders(img((x) => (x < 12 || x >= w - 12 ? 0 : 120)), w, h);
  assert.equal(bars.left, 0.1); assert.equal(bars.right, 0.1);
  const iris = blackBorders(img((x, y) => (Math.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)) > 1.05 ? 0 : 120)), w, h);
  assert.ok(iris.corners >= 0.6 && iris.left === 0, `round frame: corners ${iris.corners}`);
});
