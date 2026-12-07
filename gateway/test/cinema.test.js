import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { directorLayer, lightCards, pickCards, DIRECTIONS, wordCount } from '../src/cinema.js';
import { createPromptAdapter, loadMemos } from '../src/prompt-adapter.js';
import { renderLook, handsAction, HANDS_ANCHOR, HOLD_PROMPT_FRAME, focusParts, opticsBrief } from '../src/look.js';
import { QC_KINDS } from '../src/qc.js';

const CINEMA = JSON.parse(fs.readFileSync(new URL('../src/prompt-memos/cinema.json', import.meta.url), 'utf8'));

test('cinema atlas build: sizes stay inside the budget (core ≤ 900 words, card ≤ 120, one request ≤ 1700 even with no scheme picked)', () => {
  assert.ok(wordCount(CINEMA.core) <= 900, `core ${wordCount(CINEMA.core)} words`);
  for (const c of CINEMA.light) assert.ok(wordCount(c.card) <= 120, `${c.id} card ${wordCount(c.card)} words`);
  for (const d of DIRECTIONS) assert.ok(wordCount(directorLayer(d)) <= 1700, `${d}: ${wordCount(directorLayer(d))} words (no-match fallback lists every scheme)`);
});

test('cinema atlas build: ideas never ship; trial cards only with cinematic-trial', () => {
  assert.ok(CINEMA.light.every((c) => ['trial', 'tested', 'approved'].includes(c.status)));
  const shipped = lightCards('cinematic');
  assert.ok(shipped.length && shipped.every((c) => c.status === 'tested' || c.status === 'approved'));
  const trial = lightCards('cinematic-trial');
  assert.ok(trial.length > shipped.length);
  const trialOnly = trial.find((c) => c.status === 'trial');
  assert.doesNotMatch(directorLayer('cinematic'), new RegExp(`- ${trialOnly.id},`));
  assert.match(directorLayer('cinematic-trial'), new RegExp(`- ${trialOnly.id},`));
  assert.equal(directorLayer('noir'), null);
  for (const bad of ['constructor', '__proto__', 'toString']) { assert.equal(directorLayer(bad), null, bad); assert.deepEqual(lightCards(bad), [], bad); }
  assert.doesNotMatch(directorLayer('cinematic-trial'), /<index>/);
});

test('cinema core: the user wins, nothing is forbidden that the user did not ask, no optics words of its own', () => {
  const core = CINEMA.core;
  assert.match(core, /user's own words first/);
  assert.match(core, /Never add exclusions the user did not ask for/);
  assert.match(core, /never write millimetres or f-numbers/);
  assert.match(core, /level_sentence word for word/, 'the engine\'s focus words are kept, not dropped');
  assert.doesNotMatch(core, /small reaction/, 'no small actions of its own (final check forbids them)');
  assert.doesNotMatch(core, /\bshe\b/i, 'the core speaks of the subject, not of a woman (quoted examples may say "her")');
  assert.match(core, /follows what is visible on the subject/);
  for (const c of CINEMA.light) assert.doesNotMatch(c.card, /\bshe\b/i, c.id);
});

test('Adapt: the director layer goes in only when asked, built from the atlas', async () => {
  const seen = [];
  const llm = { async chat(user, body) { seen.push(body.system); return { text: JSON.stringify({ prompt: 'A woman sips coffee by the window.', changes: [], missing: [] }), model: 'local:test', costUsd: 0, ms: 1 }; } };
  const a = createPromptAdapter({ llm });
  const base = { prompt: 'A woman sips coffee.', model: { family: 'seedance-2.5', name: 'Seedance 2.5', kind: 'video' }, llm: 'local:test', as: 'text', context: { mode: 'text-to-video', duration: 5, aspect: '16:9' } };
  await a.adapt({ id: 1 }, base);
  await a.adapt({ id: 1 }, { ...base, direction: 'cinematic' });
  await a.adapt({ id: 1 }, { ...base, direction: 'cinematic-trial' });
  await a.adapt({ id: 1 }, { ...base, direction: 'anything' });
  assert.match(seen[1], /"scene": "<your scene brief/);
  assert.doesNotMatch(seen[0], /"scene":/);
  assert.doesNotMatch(seen[0], /DIRECTOR LAYER/);
  assert.match(seen[1], /12\. The one exception to rule 1[\s\S]*DIRECTOR LAYER/);
  assert.match(seen[1], /and it is not light, composition or realism added by rule 12/);
  const trialOnly = lightCards('cinematic-trial').find((c) => c.status === 'trial');
  assert.doesNotMatch(seen[1], new RegExp(`- ${trialOnly.id},`));
  assert.match(seen[2], new RegExp(`- ${trialOnly.id},`));
  assert.doesNotMatch(seen[3], /DIRECTOR LAYER/);
});

test('Adapt returns the scene brief and the light scheme when the model gives them', async () => {
  const llm = { async chat() { return { text: JSON.stringify({ prompt: 'A woman reads a letter by a bedside lamp.', changes: [], missing: [], scene: 'Night bedroom interior; a small lamp to her left.', light_scheme: 'L02' }), model: 'local:test', costUsd: 0, ms: 1 }; } };
  const a = createPromptAdapter({ llm });
  const r = await a.adapt({ id: 1 }, { prompt: 'A woman reads a letter at night; the only light is a bedside lamp.', model: { family: 'seedance-2.5', name: 'Seedance 2.5', kind: 'video' }, llm: 'local:test', as: 'text', direction: 'cinematic', context: { mode: 'text-to-video', duration: 5, aspect: '16:9' } });
  assert.equal(r.scene, 'Night bedroom interior; a small lamp to her left.');
  assert.equal(r.lightScheme, 'L02');
});

test('frame anchor: an action with the hands and an object keeps the frame off the hands (Seedance)', () => {
  assert.ok(handsAction('she lifts a cup of coffee to her lips'));
  assert.ok(handsAction('He is pouring the cocktail from the shaker.'));
  assert.ok(!handsAction('She walks along the street.'));
  assert.ok(!handsAction('She holds her breath, while a phone lies on the table.'), 'another clause');
  assert.ok(!handsAction('She lifts a cup; the camera follows her hands up to her lips.'), 'the author asks to follow the hands');
  assert.ok(!handsAction('A close-up of her hands as she lifts the cup.'));
  const look = { on: true, camera: 'modern', lens: 'clean', focal: 50, aperture: 'f/2.8' };
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const withCup = renderLook('Action: she lifts a cup of coffee to her lips and takes a slow sip.', look, { memo });
  const walking = renderLook('Action: she walks along the street.', look, { memo });
  assert.ok(withCup.includes(HOLD_PROMPT_FRAME) && withCup.includes(HANDS_ANCHOR), withCup);
  assert.ok(walking.includes(HOLD_PROMPT_FRAME) && !walking.includes(HANDS_ANCHOR), walking);
});

test('QC knows a wrong shot size, not an asked-for camera move', async () => {
  assert.ok(QC_KINDS.includes('framing'));
  const src = fs.readFileSync(new URL('../src/qc.js', import.meta.url), 'utf8');
  assert.match(src, /framing change the prompt asks for/);
});

test('atlas build script: strict on malformed atlas', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const path = await import('node:path');
  const run = (core, light) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-'));
    fs.writeFileSync(path.join(d, 'core.md'), core); fs.writeFileSync(path.join(d, 'light.md'), light);
    const out = path.join(d, 'out.json');
    try { execFileSync(process.execPath, [new URL('../scripts/build-cinema.mjs', import.meta.url).pathname, d, out], { stdio: 'pipe' }); return JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { return String(e.stderr || e.message); }
  };
  const card = (id, st, words = 'lamp') => `### ${id}. T\n- **Указатель:** \`x\`\n${words ? `- **Слова:** \`${words}\`\n` : ''}- **Карточка:** \`Some light.\`\n- **Статус:** ${st}\n`;
  const core = '```\nCORE\n<index>\n```\n';
  const ok = run(core, `# L\r\n\r\n${card('L01', '✅ ok')}\n${card('L02', '🧪 idea')}`);
  assert.equal(typeof ok, 'object', ok); assert.deepEqual(ok.light.map((c) => c.id), ['L01']);
  assert.match(run('```\nCORE <index> <index>\n```', card('L01', '✅')), /exactly one <index>/);
  assert.match(run(core, card('L01', '✅ ok', '')), /no selection words/);
  assert.match(run(core, card('L01', '✅ ok', 'lamp, lamp')), /repeats a selection word/);
  assert.deepEqual(run(core, card('L01', '✅ ok', 'lamp, -day')).light[0].not, ['day']);
  assert.match(run(core, card('L01', 'maybe')), /known status/);
  assert.match(run(core, card('L01', '✅') + '\n' + card('L01', '✅')), /twice/);
  assert.match(run(core, card('L01', '🧪')), /no tested/);
  assert.match(run(core, card('L01', '✅') + '\n### Notes\n'), /every ### heading/);
});

test('the engine blur sentence never adds lights; the guide names only the scene\'s own (12.11, Codex x94)', () => {
  const look = { on: true, camera: 'modern', lens: 'clean', aperture: 'f/1.4' };
  const only = 'Light: the only light is the candles on the table.';
  assert.doesNotMatch(focusParts(look, { userText: only }).text, /glowing discs/);
  assert.doesNotMatch(focusParts(look, { userText: 'A bar at night, small warm bulbs on the back wall.' }).text, /glowing discs/, 'the engine sentence never adds lights; the text model names the scene\'s own');
  assert.match(opticsBrief(look, 'A bar at night, small warm bulbs on the back wall.', 'seedance').background_blur, /only the lights the scene has behind the subject become large glowing discs/);
  assert.doesNotMatch(focusParts(look, { userText: 'A city street at midday, parked cars and shop fronts.' }).text, /glowing discs/, 'a day street without lamps');
  assert.doesNotMatch(focusParts(look, { userText: 'A café by day with large windows; the window light warms her face.' }).text, /glowing discs/, 'the verb "light" is not a source');
  const day = 'A sunny city street, shop fronts and parked cars behind her.';
  const close = { ...look, shot: 'head-shoulders' };
  assert.doesNotMatch(focusParts(close, { userText: day, shot: 'head-shoulders' }).text, /\blights\b/, 'no "colours and lights" on a day street (12.22 dry run)');
  assert.doesNotMatch(JSON.stringify(opticsBrief(close, day, 'seedance')), /\blights\b/);
  const b = opticsBrief(look, only, 'seedance');
  assert.doesNotMatch(b.background_blur, /glowing discs/);
  assert.doesNotMatch(b.level_sentence, /glowing discs/);
});

test('a group in the frame gets no one-person frame edges (Codex x95)', async () => {
  const { framingEdges } = await import('../src/look.js');
  assert.equal(framingEdges('Framing: medium shot of the whole table and all four friends.', { on: true, aperture: 'f/1.4' }), null);
  assert.ok(framingEdges('Framing: waist-up shot of the woman.', { on: true, aperture: 'f/1.4' }));
});

test('cinema: schemes are picked by the user words (12.25 scenes), no match keeps them all', () => {
  const ids = (t, d = 'cinematic-trial') => pickCards(d, t).map((c) => c.id);
  const cases = {
    'she sits at a small café table by a large window. Scene: a bright café in the late morning: the window beside her, other tables several metres behind her.': 'L03',
    'Scene: a bright café in the daytime with large windows: shelves with cups and plants behind her.': 'L04',
    'she sits on a wooden park bench. Scene: a city park in the daytime: trees and a gravel path behind her.': 'L17',
    'she sits on a seat in a moving metro train carriage. Scene: inside a metro carriage: rows of seats.': 'L14',
    'she sits on the edge of her bed at night. Scene: a small bedroom at night, a bedside table with a small lamp. Light: the only light is the small bedside lamp.': 'L02',
    'Scene: a small dark room at night: three candles burning on the table. Light: the only light is the candles.': 'L13',
    'she stands behind the bar. Scene: a dim cocktail bar at night: small warm bulbs and a neon sign.': 'L01',
    'Scene: a sunny city street. Light: hard afternoon sun from frame left, straight onto her face.': 'L05',
  };
  for (const [t, id] of Object.entries(cases)) {
    const got = ids(t);
    assert.equal(got[0], id, `${id}: ${got.join(',')}`);
    assert.ok(got.length <= 3);
  }
  assert.ok(!ids(Object.keys(cases)[0]).includes('L04'), 'a window beside her is not the backlit window');
  assert.equal(pickCards('cinematic-trial', 'a red fox in deep snow').length, lightCards('cinematic-trial').length, 'no match → all schemes');
  assert.ok(pickCards('cinematic', 'a sunny city street').every((c) => c.status !== 'trial'), 'trial cards only with cinematic-trial');
  assert.equal(ids('Scene: a city street at night under streetlights.').length, lightCards('cinematic-trial').length, 'a night street is not the day street: no scheme fits, so all are listed');
  assert.ok(!ids('Scene: a sunny café in the daytime with a bar counter and windows.').includes('L01'), 'a daytime bar counter is not the night bar');
  assert.equal(ids('{"scene":"a dim cocktail bar at night","bar_top":"dark wood"}')[0], 'L01', 'JSON values and keys read as words');
  assert.equal(ids('a windowsill in a small room').length, lightCards('cinematic-trial').length, 'whole words only: windowsill is not windows');
  const one = directorLayer('cinematic-trial', Object.keys(cases)[6]);
  assert.match(one, /- L01,/); assert.doesNotMatch(one, /- L13,/);
  assert.ok(wordCount(one) < 1200);
});

test('Adapt: the director layer lists only the schemes that fit the prompt and the reference labels', async () => {
  const seen = [];
  const llm = { async chat(user, body) { seen.push(body.system); return { text: JSON.stringify({ prompt: 'x', changes: [], missing: [] }), model: 'local:test', costUsd: 0, ms: 1 }; } };
  const a = createPromptAdapter({ llm });
  const base = { model: { family: 'seedance-2.5', name: 'Seedance 2.5', kind: 'video' }, llm: 'local:test', as: 'text', direction: 'cinematic-trial', context: { mode: 'reference', duration: 5, aspect: '16:9' } };
  await a.adapt({ id: 1 }, { ...base, prompt: 'She pours a cocktail behind the bar at night.' });
  await a.adapt({ id: 1 }, { ...base, prompt: 'She reads in @img2.', context: { ...base.context, tags: [{ tag: 'img2', label: 'the metro carriage', role: 'place' }] } });
  assert.match(seen[0], /- L01,/); assert.doesNotMatch(seen[0], /- L13,/);
  assert.match(seen[1], /- L14,/); assert.doesNotMatch(seen[1], /- L01,/);
  assert.ok(wordCount(seen[0]) < wordCount(seen[0].replace(/- L01,[^\n]*\n?/, '')) + 400);
  assert.doesNotMatch(seen[0], /only person/, 'no default only-person rule (Denis 7.12)');
});

test('blur guide: no "recognisable" words that hold back the blur (12.28 park)', () => {
  const look = { on: true, camera: 'modern', lens: 'clean', aperture: 'f/1.4' };
  const park = 'A city park in the daytime: trees and a gravel path behind her, other benches further away.';
  const brief = JSON.stringify(opticsBrief(look, park, 'seedance'));
  assert.doesNotMatch(brief, /recognis/i);
});
