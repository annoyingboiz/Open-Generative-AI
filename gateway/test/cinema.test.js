import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { directorLayer, lightCards, DIRECTIONS, wordCount } from '../src/cinema.js';
import { createPromptAdapter, loadMemos } from '../src/prompt-adapter.js';
import { renderLook, handsAction, HANDS_ANCHOR, HOLD_PROMPT_FRAME } from '../src/look.js';
import { QC_KINDS } from '../src/qc.js';

const CINEMA = JSON.parse(fs.readFileSync(new URL('../src/prompt-memos/cinema.json', import.meta.url), 'utf8'));

test('cinema atlas build: sizes stay inside the budget (core ≤ 650 words, card ≤ 120, one request ≤ 1200)', () => {
  assert.ok(wordCount(CINEMA.core) <= 650, `core ${wordCount(CINEMA.core)} words`);
  for (const c of CINEMA.light) assert.ok(wordCount(c.card) <= 120, `${c.id} card ${wordCount(c.card)} words`);
  for (const d of DIRECTIONS) assert.ok(wordCount(directorLayer(d)) <= 1200, `${d}: ${wordCount(directorLayer(d))} words`);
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
  assert.doesNotMatch(directorLayer('cinematic-trial'), /<index>/);
});

test('cinema core: the user wins, nothing is forbidden that the user did not ask, no optics words of its own', () => {
  const core = CINEMA.core;
  assert.match(core, /user's own words first/);
  assert.match(core, /Never add exclusions the user did not ask for/);
  assert.match(core, /never write millimetres or f-numbers/);
  assert.doesNotMatch(core, /\bshe\b|\bher\b/i, 'cards and core speak of the subject, not of a woman');
  for (const c of CINEMA.light) assert.doesNotMatch(c.card, /\bshe\b/i, c.id);
});

test('Adapt: the director layer goes in only when asked, built from the atlas', async () => {
  const seen = [];
  const llm = { async chat(user, body) { seen.push(body.system); return { text: JSON.stringify({ prompt: 'A woman sips coffee by the window.', changes: [], missing: [] }), model: 'local:test', costUsd: 0, ms: 1 }; } };
  const a = createPromptAdapter({ llm });
  const base = { prompt: 'A woman sips coffee by the window in a café.', model: { family: 'seedance-2.5', name: 'Seedance 2.5', kind: 'video' }, llm: 'local:test', as: 'text', context: { mode: 'text-to-video', duration: 5, aspect: '16:9' } };
  await a.adapt({ id: 1 }, base);
  await a.adapt({ id: 1 }, { ...base, direction: 'cinematic' });
  await a.adapt({ id: 1 }, { ...base, direction: 'cinematic-trial' });
  await a.adapt({ id: 1 }, { ...base, direction: 'anything' });
  assert.doesNotMatch(seen[0], /DIRECTOR LAYER/);
  assert.match(seen[1], /12\. The one exception to rule 1[\s\S]*DIRECTOR LAYER/);
  assert.match(seen[1], /and it is not light, composition or realism added by rule 12/);
  const trialOnly = lightCards('cinematic-trial').find((c) => c.status === 'trial');
  assert.doesNotMatch(seen[1], new RegExp(`- ${trialOnly.id},`));
  assert.match(seen[2], new RegExp(`- ${trialOnly.id},`));
  assert.doesNotMatch(seen[3], /DIRECTOR LAYER/);
});

test('frame anchor: an action with the hands and an object keeps the frame off the hands (Seedance)', () => {
  assert.ok(handsAction('she lifts a cup of coffee to her lips'));
  assert.ok(handsAction('He is pouring the cocktail from the shaker.'));
  assert.ok(!handsAction('She walks along the street.'));
  const look = { on: true, camera: 'modern', lens: 'clean', focal: 50, aperture: 'f/2.8' };
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const withCup = renderLook('Action: she lifts a cup of coffee to her lips and takes a slow sip.', look, { memo });
  const walking = renderLook('Action: she walks along the street.', look, { memo });
  assert.ok(withCup.includes(HOLD_PROMPT_FRAME) && withCup.includes(HANDS_ANCHOR), withCup);
  assert.ok(walking.includes(HOLD_PROMPT_FRAME) && !walking.includes(HANDS_ANCHOR), walking);
});

test('QC knows a wrong shot size', () => {
  assert.ok(QC_KINDS.includes('framing'));
});
