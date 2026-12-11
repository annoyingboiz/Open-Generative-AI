import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { createTraceStore, splitSentences, attribute, sendTimeAdditions, redact, promptEdits } from '../src/astra-trace.js';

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
  assert.equal(g.method, 'exact'); assert.equal(g.renderedBy, 'code:source-guard');
  assert.equal(l.sources[0].owner, 'C1'); assert.equal(l.sources[0].detail.emitterId, 'light:x'); assert.equal(l.sources[0].detail.hardness, 'soft');
  assert.equal(own.method, 'writer-own');
  assert.deepEqual(a.coverage, { method: 'matching', sentences: 3, linked: 2, firm: 2, candidates: 0, writerOwn: 1 });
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
  // One sentence, three owners (Codex x155): the colourist's palette, the director's colour parameter, clear air.
  assert.ok(['C4', 'B', 'C3'].every((o) => a.sentences[1].owners.includes(o)), JSON.stringify(a.sentences[1].sources));
});

test('attribution: a sentence that denies what a field says is not that field; a lamp that is off is not the lamp that is on', () => {
  const wv = { authorLight: ['The pendant lamp is on.'], lightingResults: [{ direction: 'from frame left', results: ['The shelves stay dark.'] }] };
  const a = attribute('The pendant lamp is off. The shelves do not stay dark.', { writerView: wv });
  assert.ok(!a.sentences[0].sources.some((x) => x.path.startsWith('writerView.authorLight') && x.score >= 0.6), JSON.stringify(a.sentences[0].sources));
  assert.ok(!(a.sentences[1].sources[0]?.score >= 0.6), JSON.stringify(a.sentences[1].sources));
});

test('trace safety: signed links, keys and tokens never reach the store; prompt edits between review and send are recorded', () => {
  const r = redact({ input: { userText: 'see https://cdn.example.com/a.png?X-Amz-Signature=abc123def456 and api_key=sk-abcdefghijklmnop1234 Bearer abcdefghijk.lmnop' }, h: 'a'.repeat(64), img: 'data:image/png;base64,AAAABBBBCCCC' });
  const j = JSON.stringify(r);
  assert.ok(!/X-Amz|abc123|sk-abcdef|abcdefghijk\.lmnop|AAAABBBB/.test(j), j);
  assert.ok(j.includes('a'.repeat(64)));
  const same = promptEdits('Subject: The woman from @image1 sits. The lamp glows.', 'Subject: The woman from image 1 sits. The lamp glows.');
  assert.equal(same.edited, false, JSON.stringify(same));
  const changed = promptEdits('The woman sits. The lamp glows.', 'The woman sits. The lamp is dark. Neon everywhere.');
  assert.equal(changed.edited, true);
  assert.deepEqual(changed.removed.map((x) => x.text), ['The lamp glows.']);
});

test('writer map: the writer cites view ids per sentence; known ids become authoritative owners; unknown ids are reported', async () => {
  const { claimRegistry, applyWriterMap, attribute } = await import('../src/astra-trace.js');
  const wv = { lightingResults: [{ direction: 'from frame right', results: ['Warm light grazes her cheekbone.'] }], lightPlan: { background: 'Behind her the café falls darker than her face.' }, colour: { palette: ['amber'] } };
  const reg = claimRegistry(wv);
  assert.deepEqual(Object.keys(reg).sort(), ['COL', 'L1', 'L1-1', 'P1']);
  assert.equal(reg.L1.owner, 'C1'); assert.equal(reg.P1.owner, 'code:light-scheme');
  const prompt = 'Style: Warm light from frame right grazes her cheekbone. Behind her the café falls darker than her face. Amber tones.';
  const a = attribute(prompt, { writerView: wv });
  const rep = applyWriterMap(a, [{ sentence: 'Warm light from frame right grazes her cheekbone.', ids: ['L1'] }, { sentence: 'Amber tones.', ids: ['COL', 'X9'] }, { sentence: 'Not in it.', ids: ['L1'] }], reg);
  assert.equal(rep.used, 2); assert.deepEqual(rep.unknownIds, ['X9']); assert.equal(rep.notInPrompt, 1);
  assert.equal(a.sentences[0].method, 'writer-map'); assert.deepEqual(a.sentences[0].claimIds, ['L1']); assert.deepEqual(a.sentences[0].owners, ['C1']);
  assert.ok(Object.keys(reg).every((id) => id.length > 1), 'no one-letter ids (they would match words)');
});

test('x161: the writer map is checked before the prompt is accepted — required, known ids, every light sentence covered, a cited result must be said', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from frame right', results: ['Warm light grazes her cheekbone.'] }], colour: { palette: ['amber'] } });
  const prompt = 'Subject: x.\nStyle: Warm light from frame right grazes her cheekbone. Amber tones throughout.';
  assert.deepEqual(checkWriterMap(prompt, null, reg).hard, ['the writer gave no sentence map']);
  assert.deepEqual(checkWriterMap(prompt, [{ sentence: 'Warm light from frame right grazes her cheekbone.', ids: ['L1', 'L1-1'] }, { sentence: 'Amber tones throughout.', ids: ['COL'] }], reg).hard, []);
  assert.ok(checkWriterMap(prompt, [{ sentence: 'Warm light from frame right grazes her cheekbone.', ids: ['L1'] }], reg).hard.some((h) => /no decision/.test(h)), 'an uncovered light sentence');
  assert.ok(checkWriterMap(prompt, [{ sentence: 'Warm light from frame right grazes her cheekbone.', ids: ['L9'] }, { sentence: 'Amber tones throughout.', ids: ['COL'] }], reg).hard.some((h) => /unknown ids/.test(h)));
  assert.ok(checkWriterMap(prompt, [{ sentence: 'Amber tones throughout.', ids: ['COL', 'L1-1'] }, { sentence: 'Warm light from frame right grazes her cheekbone.', ids: ['L1'] }], reg).hard.some((h) => /does not say/.test(h)), 'a cited result the sentence does not say');
});

test('x163: the map covers Framing too; the plan and focus must be said by their own sentence; a faithful paraphrase passes', async () => {
  const { claimRegistry, checkWriterMap, writerMapCoverage } = await import('../src/astra-trace.js');
  const reg = claimRegistry({
    frame: { edges: 'Waist-up shot.' },
    lightPlan: { background: 'The room behind her stays in deep shadow.' },
    focus: { sentence: 'Focus holds on her eyes.' },
    lightingResults: [{ direction: 'from frame right', results: ['Warm light grazes her cheekbones and the rim of the cup.'] }],
  });
  const prompt = 'Subject: x.\nFraming: Waist-up shot. The room behind her stays in deep shadow. Focus holds on her eyes.\nStyle: Warm light from frame right skims her cheekbone and the cup rim.';
  const good = [
    { sentence: 'Waist-up shot.', ids: ['FRAME'] },
    { sentence: 'The room behind her stays in deep shadow.', ids: ['P1'] },
    { sentence: 'Focus holds on her eyes.', ids: ['FOCUS'] },
    { sentence: 'Warm light from frame right skims her cheekbone and the cup rim.', ids: ['L1', 'L1-1'] },
  ];
  assert.deepEqual(checkWriterMap(prompt, good, reg).hard, [], 'cheekbones/cheekbone and rim/rim match by stem');
  assert.deepEqual(writerMapCoverage(prompt, good), { sentences: good.map((g) => g.sentence), mapped: 4, total: 4 });
  assert.ok(checkWriterMap(prompt, good.filter((g) => g.ids[0] !== 'FOCUS'), reg).hard.some((h) => /no decision/.test(h)), 'an unmapped Framing sentence');
  const swapped = good.map((g) => (g.ids[0] === 'P1' ? { ...g, ids: ['FOCUS'] } : g.ids[0] === 'FOCUS' ? { ...g, ids: ['P1'] } : g));
  assert.ok(checkWriterMap(prompt, swapped, reg).hard.some((h) => /does not say/.test(h)), 'the plan cited on a sentence that is not its text');
  const lie = good.map((g) => (g.ids[0] === 'FRAME' ? { ...g, ids: ['FRAME', 'L1-1'] } : g));
  assert.ok(checkWriterMap(prompt, lie, reg).hard.some((h) => /does not say/.test(h)), 'a result cited on the frame sentence');
});

test('x163: the writer coverage is part of the light book identity', async () => {
  const { lightBookFingerprint } = await import('../src/astra-contract.js');
  const b = { schema: 'astra-light/1', atlas: 'light-atlas/1', paths: [], claims: [] };
  assert.notEqual(lightBookFingerprint({ ...b, writerCoverage: { mapped: 4, total: 4, given: true } }), lightBookFingerprint({ ...b, writerCoverage: { mapped: 3, total: 4, given: true } }));
});

test('x163: a Framing sentence of the writer\'s own with no light may cite nothing; one with light may not', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ frame: { edges: 'Waist-up shot.' } });
  const p = (t) => `Subject: x.\nFraming: Waist-up shot. ${t}`;
  assert.deepEqual(checkWriterMap(p('A cup sits by her hand.'), [{ sentence: 'Waist-up shot.', ids: ['FRAME'] }, { sentence: 'A cup sits by her hand.', ids: [] }], reg).hard, []);
  assert.ok(checkWriterMap(p('The wall behind her glows bright.'), [{ sentence: 'Waist-up shot.', ids: ['FRAME'] }, { sentence: 'The wall behind her glows bright.', ids: [] }], reg).hard.some((h) => /no decision/.test(h)));
});

test('x164: a quality word alone never says a result; each written occurrence needs its own entry', async () => {
  const { claimRegistry, checkWriterMap, writerMapCoverage } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from frame right', results: ['Warm light grazes her cheek.', 'Warm light grazes her cheekbones and the rim of the cup.'] }] });
  const p1 = 'Subject: x.\nStyle: Warm walls surround her.';
  assert.ok(checkWriterMap(p1, [{ sentence: 'Warm walls surround her.', ids: ['L1-1'] }], reg).hard.some((h) => /does not say/.test(h)), 'warm alone');
  const p2 = 'Subject: x.\nStyle: Warm light grazes her cheek.';
  assert.deepEqual(checkWriterMap(p2, [{ sentence: 'Warm light grazes her cheek.', ids: ['L1', 'L1-1'] }], reg).hard, []);
  const p3 = 'Subject: x.\nStyle: From frame right, light catches her cheekbones and the cup rim.';
  assert.deepEqual(checkWriterMap(p3, [{ sentence: 'From frame right, light catches her cheekbones and the cup rim.', ids: ['L1', 'L1-2'] }], reg).hard, [], 'short words like rim and cup count');
  const p4 = 'Subject: x.\nStyle: Warm light grazes her cheek. Warm light grazes her cheek.';
  const one = [{ sentence: 'Warm light grazes her cheek.', ids: ['L1-1'] }];
  assert.deepEqual(writerMapCoverage(p4, one), { sentences: ['Warm light grazes her cheek.', 'Warm light grazes her cheek.'], mapped: 1, total: 2 });
  assert.ok(checkWriterMap(p4, one, reg).hard.some((h) => /no decision/.test(h)));
  assert.deepEqual(checkWriterMap(p4, [...one, ...one], reg).hard, []);
});

test('x165: a quality-only result is matched on its own words; quality variants never prove a result; same-target words pass', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from frame right', results: ['Warm glow.', 'A glowing face.', 'Warm light grazes her face.'] }], colour: { palette: ['blue'] } });
  const chk = (t, ids) => checkWriterMap(`Subject: x.\nStyle: ${t}`, [{ sentence: t, ids }], reg).hard;
  assert.ok(chk('Blue tones shape the frame.', ['COL', 'L1-1']).some((h) => /does not say/.test(h)), 'nothing in common with a quality-only result');
  assert.deepEqual(chk('A warm glow from frame right.', ['L1', 'L1-1']), []);
  assert.ok(chk('Glowing signs recede behind her.', ['L1-2']).some((h) => /does not say/.test(h)), 'glowing alone');
  assert.deepEqual(chk('A golden glow skims her visage.', ['L1-3']), [], 'visage = face');
});

test('Gate 1b A_3: a quality word counts once a content word is shared', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from frame right, high above', results: ['Warm light follows the screen-right cheekbone; the far cheek stays dark.', 'Pale folds alternate with shaded hollows across her chest.'] }] });
  const t = 'High screen-right warm white traces her cheekbone, leaving the far cheek dark, modelling pale folds and warming wood right of the coffee.';
  assert.deepEqual(checkWriterMap(`Subject: x.\nStyle: ${t}`, [{ sentence: t, ids: ['L1', 'L1-1', 'L1-2'] }], reg).hard, []);
  const u = 'Pale walls surround her.';
  assert.ok(checkWriterMap(`Subject: x.\nStyle: ${u}`, [{ sentence: u, ids: ['L1-2'] }], reg).hard.some((h) => /does not say/.test(h)));
});

test('A-211: a long result is said when the sentence keeps its target and says its light (the light cited too)', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from frame right, high above', results: ['Warm light picks out one cheekbone.'] }, { direction: 'from behind and to frame right of the subject, high above', results: ['One shoulder catches a little warmth against the dim shelves.'] }] });
  const t = 'Warm white from high behind at frame right warms one shoulder.';
  const chk = (ids) => checkWriterMap(`Subject: x.\nStyle: ${t}`, [{ sentence: t, ids }], reg).hard;
  assert.deepEqual(chk(['L2', 'L2-1']), []);
  assert.ok(chk(['L2-1']).some((h) => /does not say/.test(h)), 'without its light the target alone is not enough for a long result');
  const u = 'Warm white from high behind at frame right warms the wall.';
  assert.ok(checkWriterMap(`Subject: x.\nStyle: ${u}`, [{ sentence: u, ids: ['L2', 'L2-1'] }], reg).hard.some((h) => /does not say/.test(h)), 'no content word of the result: refused');
  const v = 'Warm white from high behind at frame right warms the dim shelves.';
  assert.ok(checkWriterMap(`Subject: x.\nStyle: ${v}`, [{ sentence: v, ids: ['L2', 'L2-1'] }], reg).hard.some((h) => /does not say/.test(h)), 'only the backdrop shared: refused (Codex x179)');
});

test('Codex x180: the backdrop phrase is short — "behind her" alone, or a short noun phrase that ends the clause', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from behind the subject', results: ['The practicals behind her form warm bokeh.'] }] });
  const t = 'Warm bokeh dots the background.';
  assert.deepEqual(checkWriterMap(`Subject: x.\nStyle: ${t}`, [{ sentence: t, ids: ['L1-1'] }], reg).hard, []);
});

test('E-213: the fixed "in the frame from the first frame to the last" sentence says its alive layer', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ layers: [{ names: ['the man'], where: 'in front of the focus', looks: 'out of focus, a soft shape of its own colours', alive: true }, { names: ['the shelf'], where: 'behind the focus', looks: 'soft' }] });
  const t = 'It is in the frame from the first frame to the last.';
  const p = `Subject: x.\nFraming: ${t}`;
  assert.deepEqual(checkWriterMap(p, [{ sentence: t, ids: ['Y1'] }], reg).hard, []);
  assert.ok(checkWriterMap(p, [{ sentence: t, ids: ['Y2'] }], reg).hard.length, 'not for a layer that is not alive');
});

test('Codex x181: "behind her chair" is the backdrop; a preposition is never a content word', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from behind the subject', results: ['A soft rim outlines her hair behind her chair.', 'Warm light behind her.'] }] });
  const chk = (t, ids) => checkWriterMap(`Subject: x.\nStyle: ${t}`, [{ sentence: t, ids }], reg).hard;
  assert.ok(chk('From behind the subject the lamp warms her chair.', ['L1', 'L1-1']).some((h) => /does not say/.test(h)), 'only the backdrop chair');
  assert.deepEqual(chk('From behind the subject a soft rim outlines her hair.', ['L1', 'L1-1']), []);
  assert.ok(chk('A cool blue lamp glows behind the sofa.', ['L1', 'L1-2']).some((h) => /does not say/.test(h)), '"behind" is not a shared word');
});

test('Codex x183: a longer backdrop after "the" is removed too ("against the dim wooden shelves")', async () => {
  const { claimRegistry, checkWriterMap } = await import('../src/astra-trace.js');
  const reg = claimRegistry({ lightingResults: [{ direction: 'from frame right, high above', results: ['One shoulder catches warmth against the dim wooden shelves.'] }] });
  const t = 'Warm light from high frame right warms the dim wooden shelves.';
  assert.ok(checkWriterMap(`Subject: x.\nStyle: ${t}`, [{ sentence: t, ids: ['L1', 'L1-1'] }], reg).hard.some((h) => /does not say/.test(h)));
});
