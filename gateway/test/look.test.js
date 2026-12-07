import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLook, renderLook, lookHints, lookAdvice, lookForClient, shotEdges, framingEdges } from '../src/look.js';
import { loadMemos } from '../src/prompt-adapter.js';

const look = cleanLook({ on: true, camera: 'film-35', lens: 'anamorphic', focal: 50, aperture: 'f/2.8', era: '1970s', light: 'golden-hour', move: 'dolly-in' });

test('look: only known ids; names used before 18.11 are mapped', () => {
  assert.equal(cleanLook({ camera: 'nope', lens: '<script>' }), null);
  const old = cleanLook({ on: true, camera: 'Classic 16mm Film', lens: 'Halation Diffusion', focal: 8, aperture: 'f/11' });
  assert.deepEqual([old.camera, old.lens, old.focal, old.aperture, old.filter], ['film-16', 'clean', 12, 'f/11', 'diffusion']);
  assert.equal(cleanLook({ on: false, era: '1980s' }).on, false);
});

test('look: each model gets it in its place', () => {
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const veo = renderLook('A woman walks through a market', look, { kind: 'video', memo: memos.veo });
  assert.match(veo, /^Shot on 35mm motion-picture colour negative film.*not digitally sharp\. Anamorphic lens.*slow dolly-in toward the subject\. A woman/);
  assert.match(veo, /A woman walks through a market\. Lighting: warm low golden-hour/);
  // Block mode (docs/ux/43 §3, 44 §C): the user's text stays, the look below in labelled blocks.
  const seed = renderLook('Subject: a woman\nCamera: medium shot', look, { kind: 'video', memo: memos.seedance, ratio: '16:9' });
  assert.match(seed, /^Subject: a woman\nCamera: medium shot\. Start from exactly the camera angle, camera height and shot size the prompt describes\. Slow dolly-in toward the subject\.$/m, 'the user\'s Camera: block gets the frame lock and the move');
  assert.match(seed, /^FRAMING Waist-up shot\..* Natural depth of field: the subject is sharp; the background is only slightly soft/m, 'Seedance: focus from the optics (35 mm film, 50 mm, f/2.8, waist-up ≈ 0.4 %), inside the framing line (5.12)');
  assert.doesNotMatch(seed, /^FOCUS /m);
  assert.match(seed, /^STYLE Soft highlight roll-off.*Oval out-of-focus highlights in the background, slight softening at the frame corners, slightly muted colours\. Warm low golden-hour.*1970s period/m);
  assert.match(seed, /^TECH Shot on 35mm motion-picture colour negative film\. The picture fills the whole 16:9 frame edge to edge, no black bars, no border, no pillarbox or letterbox, square corners\.$/m);
  const kling = renderLook('A woman walks.', look, { kind: 'video', memo: memos.kling });
  // FRAMING on for Kling and Seedance (docs/ux/46 §6.1, §8; approved by Denis), target wording.
  assert.match(kling, /^A woman walks\.\n\nFRAMING Waist-up shot\. Top edge of the frame just above the head, bottom edge at the waist\./);
  assert.match(seed, /^FRAMING Waist-up shot\./m);
  assert.ok(kling.indexOf('FRAMING') < kling.indexOf('FOCUS') && kling.indexOf('FOCUS') < kling.indexOf('CAMERA') && kling.indexOf('CAMERA') < kling.indexOf('STYLE') && kling.indexOf('STYLE') < kling.indexOf('TECH'));
  for (const p of [seed, kling]) {
    const ours = p.replace(/^(Subject|Camera|A woman)[^\n]*\n?/gm, '');
    assert.doesNotMatch(ours, /\blens\b|\b\d+\s?mm\b(?! motion-picture)/i, 'no "lens", no mm value (film gauge excepted)');
  }
  const img = renderLook('A portrait', look, { kind: 'image', memo: memos['nano-banana'] });
  assert.match(img, /^A portrait\. Shot on 35mm motion-picture/);
  assert.doesNotMatch(img, /dolly/, 'no camera move for pictures');
  const json = JSON.parse(renderLook('{"subject":"woman","Lighting":"mine"}', look, { kind: 'image' }));
  assert.match(json.Lighting, /^mine; warm low golden-hour/, 'added to the user key, any letter case');
  assert.match(json.camera, /35mm motion-picture/);
  const sj = JSON.parse(renderLook('{"subject":"woman","camera":"medium shot"}', look, { kind: 'video', memo: memos.seedance }));
  // Block mode with a JSON prompt: the blocks as keys, added to the user's own; no "lens", no mm.
  assert.match(sj.camera, /^medium shot; Start from exactly the camera angle.*Slow dolly-in toward the subject\.$/);
  assert.match(sj.style, /Oval out-of-focus highlights.*Warm low golden-hour.*1970s period/);
  assert.match(sj.tech, /^Shot on 35mm motion-picture colour negative film\./);
  assert.doesNotMatch(JSON.stringify(sj), /\blens\b|50\s?mm/i);
  const kj = JSON.parse(renderLook('{"scene":"woman"}', look, { kind: 'video', memo: memos.kling, framed: true }));
  assert.match(kj.tech, /^Keep the focus, colour and image texture of the first frame/);
  assert.doesNotMatch(JSON.stringify(kj), /\blens\b|framing|golden/i);
  const vj = JSON.parse(renderLook('{"subject":"woman"}', look, { kind: 'video', memo: memos.veo }));
  assert.ok(vj.cinematography && vj.style, 'Veo JSON keys');
  const vo = JSON.parse(renderLook('{"Cinematography":{"shot":"wide"}}', look, { kind: 'video', memo: memos.veo }));
  assert.equal(vo.Cinematography.shot, 'wide');
  assert.match(vo.Cinematography.look, /35mm motion-picture/, 'an object block gets the look as its own field');
  // An adapted Veo prompt in blocks: the look joins the blocks instead of a first sentence.
  const vb = renderLook('Cinematography: wide shot.\nSubject: a woman.\nStyle: muted.', look, { kind: 'video', memo: memos.veo });
  assert.match(vb, /^Cinematography: wide shot; Shot on 35mm motion-picture/m);
  assert.match(vb, /^Style: muted; warm low golden-hour/m);
  assert.equal(renderLook('[1,2]', look, { kind: 'image' }), '[1,2]');
});

test('look: unusual combinations give hints, not errors', () => {
  const odd = cleanLook({ on: true, camera: 'phone', lens: 'fisheye', focal: 85, aperture: 'f/1.4' });
  const hints = lookHints(odd, { aspect: '16:9' });
  assert.ok(hints.some((h) => /Fisheye lenses are usually 8–16 mm/.test(h)));
  assert.ok(hints.some((h) => /Phone rarely gives strong background blur/.test(h)));
  assert.ok(hints.every((h) => /Experiment!$/.test(h)));
  assert.deepEqual(lookHints(look, { aspect: '16:9' }), []);
  assert.ok(lookHints(look, { aspect: '9:16' }).some((h) => /widescreen/.test(h)));
});

test('look: advice names its block (package 04)', () => {
  const odd = cleanLook({ on: true, camera: 'phone', lens: 'fisheye', focal: 85, aperture: 'f/1.4' });
  const advice = lookAdvice(odd, { aspect: '16:9' });
  assert.ok(advice.length >= 2 && advice.every((a) => a.block === 'camera'));
  const zoom = lookAdvice(cleanLook({ on: true, lens: 'clean', move: 'zoom-in' }), { kind: 'video', aspect: '16:9' });
  assert.ok(zoom.some((a) => a.block === 'move' && /can’t zoom/.test(a.text)));
});

test('look: the browser gets labels, not prompt words', () => {
  const c = lookForClient();
  // Seven cameras (handoff 17, §3); the old ones are not offered.
  assert.deepEqual(c.cameras.map((x) => x.id), ['modern', 'film-35', 'film-16', 'super-8', 'dv', 'vhs', 'phone']);
  assert.ok(c.lenses.length >= 9 && c.eras.length && c.lights.length && c.moves.length);
  assert.ok(!JSON.stringify(c).includes('motion-picture'));
});

test('look: planner answers and old shots keep their look', async () => {
  const { cleanShot } = await import('../src/director.js');
  const s = cleanShot({ camera: 'film-35 (Classic film grain and color)', lens: 'Halation Diffusion', focal: '14mm', aperture: 'f/4' }, { id: 's1' });
  assert.deepEqual([s.camera, s.lens, s.filter, s.focal, s.aperture], ['film-35', 'clean', 'diffusion', 16, 'f/4']);
});

test('palette and genre (Studio Look panel) are cleaned and written into the prompt', () => {
  const look = cleanLook({ palette: 'noir', genre: 'thriller', palette_bad: 'x' });
  assert.equal(look.palette, 'noir');
  assert.equal(look.genre, 'thriller');
  assert.equal(cleanLook({ palette: 'nope' }), null);
  const out = renderLook('A man waits at a bus stop.', look, { kind: 'video' });
  assert.match(out, /black-and-white noir grade/);
  assert.match(out, /thriller tone/);
  const json = JSON.parse(renderLook('{"scene":"a man waits"}', look, { kind: 'video' }));
  assert.match(json.color, /noir/);
  assert.match(json.genre, /thriller/);
});

test('camera pipeline (handoff 17): start frame, old cameras, per-model words, no texture words', async () => {
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const { CAMERAS, textureOf, KEEP_FRAME, KEEP_FRAME_BLOCKS, reshootPrompt } = await import('../src/look.js');
  const full = cleanLook({ on: true, camera: 'phone', lens: 'anamorphic', focal: 24, aperture: 'f/2', filter: 'diffusion', move: 'push-in', light: 'golden-hour' });
  // §4 rule 1: from a start frame no camera, lens or aperture words; the keep line; the move stays.
  for (const id of ['kling', 'seedance', 'wan', 'veo', 'minimax']) {
    const p = renderLook('A woman walks.', full, { kind: 'video', memo: memos[id], framed: true, ratio: '16:9' });
    const blocks = id === 'kling' || id === 'seedance';
    assert.ok(p.includes(blocks ? KEEP_FRAME_BLOCKS : KEEP_FRAME), id);
    assert.doesNotMatch(p, /smartphone|phone lens|anamorphic|24mm|f\/2|depth of field|Pro-Mist|Overall style|Visual style/i, id);
    assert.match(p, id === 'kling' ? /very slight slow move closer/i : /push-in/i, id);
    // Doc 42, answer 1: Phone keeps its handheld behaviour line (motion, not look).
    assert.match(p, blocks ? /^CAMERA Handheld\. The video is filmed on a phone held in one hand\..*horizon tilts a little to the left and to the right\. No phone or other device is visible in the picture\.(?: (?:Very slight slow move closer|Fast push-in)[^\n]*)?\n\nA woman walks\./is
      : /\nHandheld phone video - small natural hand shake.*No phone or other device is visible in the picture\.\n/, id);
    assert.doesNotMatch(p, /continuous shot|Not cinematic|computational HDR/, id);
    // Block mode from a start frame (doc 43 §3.5): only CAMERA and the keep line; no FRAMING, FOCUS, STYLE, light.
    if (blocks) assert.doesNotMatch(p, /FRAMING|FOCUS|STYLE|golden-hour|\blens\b/, id);
  }
  // Another camera from a start frame: no behaviour line.
  assert.doesNotMatch(renderLook('A woman walks.', cleanLook({ on: true, camera: 'vhs' }), { kind: 'video', memo: memos.kling, framed: true }), /Handheld/);
  // An image from a start frame (not a video): no behaviour line either.
  assert.doesNotMatch(renderLook('A woman walks.', cleanLook({ on: true, camera: 'phone' }), { kind: 'image', framed: true }), /Handheld/);
  // A JSON prompt from a start frame: the line goes with the camera movement.
  assert.match(JSON.parse(renderLook('{"scene":"a woman walks"}', cleanLook({ on: true, camera: 'phone' }), { kind: 'video', framed: true })).camera_movement, /^Handheld phone video/);
  // Old cameras stay as stored and add nothing (shown as Modern).
  const old = cleanLook({ on: true, camera: 'digital' });
  assert.equal(old.camera, 'digital');
  assert.equal(renderLook('A woman walks.', old, { kind: 'video' }), 'A woman walks.');
  assert.equal(textureOf(old), 'noise', 'old cameras are Modern: digital noise, off unless asked');
  assert.equal(textureOf(cleanLook({ on: true, camera: 'vhs' })), 'vhs');
  assert.equal(textureOf(cleanLook({ on: true, camera: 'phone' })), 'noise');
  const { textureModsOf } = await import('../src/look.js');
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'film-35', lens: 'anamorphic', filter: 'diffusion', light: 'neon' })), { lens: 'anamorphic', stock: 'night' }, 'the filter glow is the model\'s');
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'super-8', light: 'golden-hour' })), { lens: null, stock: 'day' });
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'film-35', lens: 'clean' })), { lens: 'clean', stock: null }, 'a chosen lens: its falloff in the lens pass');
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'modern', lens: 'anamorphic', filter: 'diffusion' })), { lens: 'anamorphic', stock: null }, 'a lens on a digital camera: the lens pass too');
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'modern', lens: 'vintage-prime', aperture: 'f/2', focal: 35, coverage: true, thorium: true })), { lens: 'vintage-prime', stock: null, n: 2, focal: 35, coverage: true, thorium: true });
  assert.deepEqual(textureModsOf(cleanLook({ on: true, aperture: 'f/1.4' })), { lens: 'clean', stock: null, n: 1.4 }, 'camera and lens on Auto, aperture set: a clean lens at that f-number');
  assert.equal(textureModsOf(cleanLook({ on: true, camera: 'phone', lens: 'vintage-prime' })).lens, null, 'a phone has its own lens');
  assert.equal(textureModsOf(cleanLook({ on: true, lens: 'vintage-anamorphic', focal: 12 })).focal, 35, 'focal kept within the lens range');
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'phone', light: 'neon' })), { lens: null, stock: 'night', digital: 'phone' }, 'night: more sensor noise; Phone its own noise');
  // Kling: VHS and 8mm get colour and tone only, never the medium (it draws a 4:3 picture).
  for (const camera of ['vhs', 'super-8']) {
    const k = renderLook('A woman walks.', cleanLook({ on: true, camera }), { kind: 'video', memo: memos.kling });
    assert.match(k, /^STYLE /m);
    assert.doesNotMatch(k, /^TECH /m);
    assert.doesNotMatch(k, /VHS|Super 8|home recording|home movie|sprocket/i);
  }
  const kp = renderLook('A woman walks.', cleanLook({ on: true, camera: 'phone' }), { kind: 'video', memo: memos.kling, ratio: '16:9' });
  assert.match(kp, /^TECH Casual horizontal video filmed by a friend.*Wide-angle phone camera held close/m);
  assert.doesNotMatch(kp, /\blens\b/);
  assert.doesNotMatch(kp, /stretching at the frame edges/);
  // §7 (23.11): handheld behaviour and no device in the picture; Kling also one continuous shot.
  assert.match(kp, /^CAMERA Handheld phone video - small natural hand shake.*No phone or other device is visible in the picture\.$/m);
  assert.match(kp, /^TECH .*One continuous shot, no cuts\.$/m);
  const kv = renderLook('A woman walks.', cleanLook({ on: true, camera: 'phone' }), { kind: 'video', memo: memos.kling, ratio: '9:16' });
  assert.match(kv, /^TECH Casual video filmed by a friend/m, 'no orientation word away from 16:9');
  assert.doesNotMatch(kv, /vertical/);
  const sp = renderLook('A woman walks.', cleanLook({ on: true, camera: 'phone' }), { kind: 'video', memo: memos.seedance, ratio: '16:9' });
  assert.match(sp, /No phone or other device is visible in the picture/);
  assert.doesNotMatch(sp, /continuous shot/, 'Kling only');
  // Wan: the camera sentence right after "Generate single shot.", look and fill-frame in Style.
  const wan = renderLook('Generate single shot. A woman walks.', cleanLook({ on: true, camera: 'dv' }), { kind: 'video', memo: memos.wan, ratio: '16:9' });
  assert.match(wan, /^Generate single shot\. Amateur home video from the year 2000.*\. A woman walks\./);
  assert.match(wan, /^Style: Standard-definition video.*No text, no date stamp\. The picture fills the whole 16:9 frame edge to edge, no black bars, no border\.$/m);
  const wan2 = renderLook('A woman walks.', cleanLook({ on: true, camera: 'vhs' }), { kind: 'video', memo: memos.wan, ratio: '16:9' });
  assert.match(wan2, /^Generate single shot\. A 1990s VHS home recording\. A woman walks\./);
  const wanMulti = renderLook('Shot 1 [0-3s] a woman walks. Shot 2 [3-6s] she sits.', cleanLook({ on: true, camera: 'vhs' }), { kind: 'video', memo: memos.wan });
  assert.doesNotMatch(wanMulti, /Generate single shot/);
  // A start frame with only a move or a light: the keep line too.
  assert.ok(renderLook('A woman walks.', cleanLook({ move: 'orbit' }), { kind: 'video', memo: memos.kling, framed: true }).includes(KEEP_FRAME_BLOCKS));
  // No drawn texture anywhere: grain, dust, scratches, light leaks, tracking bands, timestamps belong to the filter.
  const BAD = /dust|scratch|hair|light leak|tracking|grain(?!s? *$)|timestamp(?! *$)/i;
  for (const c of CAMERAS.filter((x) => x.shot)) {
    assert.doesNotMatch(`${c.shot} ${c.look}`, /dust|scratch|light leak|tracking band/i, c.id);
    if (c.reshoot) assert.doesNotMatch(`${c.reshoot.camera} ${c.reshoot.look}`, /dust|scratch|light leak|tracking band/i, c.id);
  }
  assert.ok(BAD);
  // §5: the re-shoot prompt.
  const r = reshootPrompt(cleanLook({ on: true, camera: 'super-8' }), { ratio: '16:9' });
  assert.match(r, /^Re-shoot the scene in @img1 as a frame of a Super 8 home movie: everything in the picture stays the same: its subjects, clothes, objects and place, same moment and pose\. Soft blurry detail.*No rounded corners, no sprocket holes\. The picture fills the whole 16:9 frame, no black bars, no border\.$/);
  assert.doesNotMatch(r, /dust|scratch|light leak/i, 'check 6');
  const ra = reshootPrompt(cleanLook({ on: true, camera: 'film-35', lens: 'anamorphic', aperture: 'f/16' }), { ratio: '9:16', ref: '@image1' });
  assert.match(ra, /^Re-shoot the scene in @image1 on 35mm motion-picture colour negative film with a spherical cinema lens through an anamorphic lens:/);
  assert.match(ra, /Where the picture has small bright lights, long thin horizontal blue lens flares.*Everything is sharp from the nearest object/);
  // Phone (§5.1): canvas extension, the generic prompt, lens and aperture ignored.
  const rp = reshootPrompt(cleanLook({ on: true, camera: 'phone', lens: 'anamorphic', aperture: 'f/1.4' }), { ratio: '16:9' });
  assert.match(rp, /^@img1 is a photo placed in the middle of a larger plain grey canvas\..*The picture fills the whole 16:9 frame\.$/);
  assert.doesNotMatch(rp, /anamorphic|depth of field|flare/i);
});

test('block mode (docs/ux/43 §3, 44 §C): FRAMING from shot size or focal, user blocks kept, no lens words', async () => {
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const { SHOTS, FOCAL_SHOT } = await import('../src/look.js');
  const klingF = memos.kling;
  assert.ok(memos.kling.look.framing && memos.seedance.look.framing, 'FRAMING on for Kling and Seedance (docs/ux/46)');
  const k = (p, l) => renderLook(p, cleanLook(l), { kind: 'video', memo: klingF, ratio: '16:9' });
  // Focal → default shot size; a shot size set elsewhere (storyboard names too) wins; Auto focal → no FRAMING.
  assert.match(k('A woman.', { on: true, focal: 85 }), /^FRAMING Head-and-shoulders shot\./m);
  assert.match(k('A woman.', { on: true, focal: 135 }), /^FRAMING Face close-up\./m);
  assert.match(k('A woman.', { on: true, focal: 24, shot: 'close-up' }), /^FRAMING Face close-up\./m, 'storyboard close-up beats 24 mm');
  assert.match(k('A woman.', { on: true, focal: 85, shot: 'waist' }), /^FRAMING Waist-up shot\./m);
  assert.doesNotMatch(k('A woman.', { on: true, camera: 'film-35' }), /FRAMING/);
  assert.deepEqual(Object.keys(FOCAL_SHOT).map(Number), [12, 16, 24, 35, 50, 85, 135, 200]);
  for (const s of SHOTS) assert.doesNotMatch(s.framing, /\blens\b|\d+\s?mm|one step/i);
  // FOCUS: three tested steps.
  assert.match(k('A.', { on: true, aperture: 'f/1.4' }), /^FOCUS Subject critically sharp\. Background fully defocused/m);
  assert.match(k('A.', { on: true, aperture: 'f/4' }), /^FOCUS Subject sharp\. Background slightly soft/m);
  assert.match(k('A.', { on: true, aperture: 'f/11' }), /^FOCUS Deep focus\./m);
  // The user's own blocks: words join them; the user's FRAMING wins over ours.
  const mine = k('SCENE Shop.\n\nCAMERA Fully static, locked-off.\n\nFRAMING Medium shot. @Image1 woman centered.\n\nTECH One continuous shot', { on: true, focal: 135, aperture: 'f/11', move: 'orbit', camera: 'dv' });
  assert.match(mine, /^CAMERA Fully static, locked-off\. Camera orbits around the subject in a smooth arc\.$/m);
  // Their framing stays; the engine adds the frame edges of the size it names (6.12).
  assert.match(mine, /^FRAMING Medium shot\. @Image1 woman centered\. Top edge of the frame just above the head, bottom edge at the waist\./m);
  assert.doesNotMatch(mine, /Face close-up/);
  assert.match(mine, /^TECH One continuous shot\. Amateur home video from the year 2000/m);
  assert.match(mine, /\n\nFOCUS Deep focus\..*\n\nSTYLE Standard-definition video/s);
  assert.equal((mine.match(/^CAMERA/gm) || []).length, 1, 'no second CAMERA block');
  // A word that only starts like a label is not a block.
  assert.match(k('Focus on her eyes.', { on: true, aperture: 'f/11' }), /^Focus on her eyes\.\n\nFOCUS Deep focus\./);
  // Lens choice → its effect in STYLE, never the word "lens".
  const an = k('A.', { on: true, lens: 'vintage-anamorphic', focal: 50 });
  assert.match(an, /^STYLE Lower-contrast picture: deep blacks lifted into a milky filmic floor/m);
  assert.doesNotMatch(an, /\blens\b|50\s?mm/i);
  // Seedance: four focus steps (optics round 1, 4.12); Kling keeps three.
  const sd = (look) => renderLook('A.', cleanLook(look), { kind: 'video', memo: memos.seedance, ratio: '16:9' });
  // Seedance (5.12): the blur the optics give — default 35 mm, waist-up, modern: f/1.4 ≈ 0.9 % soft (asked as strong), f/2.8 ≈ 0.45 % slight.
  assert.match(sd({ on: true, aperture: 'f/1.4' }), /^FOCUS Aperture wide open, thin focus: the subject is sharp/m, 'physics soft → asked one step stronger (the model under-delivers)');
  assert.match(sd({ on: true, aperture: 'f/2.8' }), /^FOCUS Natural depth of field: the subject is sharp; the background is only slightly soft/m);
  assert.match(sd({ on: true, focal: 85, aperture: 'f/1.4' }), /^FRAMING Close-up\..*Aperture wide open, very thin focus/m, 'close + long + wide open: dissolved, inside FRAMING (Seedance names head and shoulders one step tighter, 12.28)');
  assert.match(sd({ on: true, camera: 'super-8', focal: 50, aperture: 'f/1.4' }), /Natural depth of field/, 'a small film frame barely blurs even at f/1.4');
  assert.match(sd({ on: true, focal: 24, aperture: 'f/1.4' }), /^FRAMING Full-body shot\..*Natural depth of field/m);
  assert.match(sd({ on: true, focal: 50, aperture: 'f/11' }), /Deep focus: everything from the subject to the far background is sharp\./);
  // Lexicon v1 (4.12): perspective in words for wide and long focal lengths, none for 35/50; never mm.
  assert.match(sd({ on: true, focal: 24 }), /^FRAMING Full-body shot\..*Wide-angle perspective: the camera is close to the subject/m);
  assert.match(sd({ on: true, focal: 135 }), /^FRAMING Face close-up\..*Telephoto perspective: the camera is far from the subject/m);
  assert.doesNotMatch(sd({ on: true, focal: 50 }), /perspective/);
  assert.doesNotMatch(sd({ on: true, focal: 35 }), /perspective/);
  // Codex x81: an explicit shot size or the user's own framing drops the perspective (they could contradict).
  assert.doesNotMatch(sd({ on: true, focal: 24, shot: 'close-up' }), /perspective/);
  assert.doesNotMatch(renderLook('Framing: medium shot, she sits at the bar.', cleanLook({ on: true, focal: 24 }), { kind: 'video', memo: memos.seedance, ratio: '16:9' }), /perspective/);
  assert.doesNotMatch(renderLook('Framing: medium shot.', cleanLook({ on: true, focal: 135, aperture: 'f/1.4' }), { kind: 'video', memo: memos.seedance, ratio: '16:9' }), /Both eyes/, 'the eye line was for our face framing');
  assert.doesNotMatch(renderLook('{"framing":"medium shot"}', cleanLook({ on: true, focal: 135, aperture: 'f/1.4' }), { kind: 'video', memo: memos.seedance, ratio: '16:9' }), /Both eyes|perspective/);
  // Fisheye: the face guard on Seedance only; the shared effect is unchanged.
  assert.match(sd({ on: true, lens: 'fisheye' }), /any face in the frame keeps natural proportions/i);
  assert.doesNotMatch(k('A.', { on: true, lens: 'fisheye' }), /natural proportions/);
  assert.doesNotMatch(sd({ on: true, focal: 24 }), /\d+\s?mm|\blens\b/i);
  assert.doesNotMatch(k('A.', { on: true, focal: 24 }), /perspective/, 'perspective words are Seedance only');
  // DV + anamorphic: slight barrel (controls §7); not with other cameras or on Kling.
  assert.match(sd({ on: true, camera: 'dv', lens: 'anamorphic' }), /slight barrel distortion/i);
  assert.match(sd({ on: true, camera: 'dv', lens: 'vintage-anamorphic' }), /slight barrel distortion/i);
  assert.doesNotMatch(sd({ on: true, camera: 'film-35', lens: 'anamorphic' }), /barrel/i);
  assert.doesNotMatch(k('A.', { on: true, camera: 'dv', lens: 'anamorphic' }), /slight barrel/i);
  // Face close-up: the eyes stay sharp.
  assert.match(sd({ on: true, focal: 135, aperture: 'f/1.4' }), /^FRAMING Face close-up\..*Both eyes stay sharp\./m);
  assert.doesNotMatch(sd({ on: true, focal: 50, aperture: 'f/1.4' }), /Both eyes/);
  assert.match(sd({ on: true, aperture: 'f/4' }), /^FOCUS Natural depth of field/m);
  assert.match(sd({ on: true, aperture: 'f/11' }), /^FOCUS Deep focus/m);
  assert.match(sd({ on: true, camera: 'super-8' }), /^TECH Super 8 film look, filmed in widescreen\./m);
  assert.match(renderLook('A.', cleanLook({ on: true, camera: 'dv' }), { kind: 'video', memo: memos.seedance, ratio: '9:16' }), /^TECH Early-2000s consumer MiniDV camcorder look\. The picture fills the whole 9:16 frame/m, 'no widescreen in portrait');
  assert.equal(sd({ on: true, lens: 'clean' }), 'A.', 'Clean (the Studio default) alone adds nothing, no frame lock either');
  assert.match(sd({ on: true, camera: 'modern', aperture: 'f/4' }), /^CAMERA Frame the shot exactly as the prompt describes/m);
  assert.equal(sd({ on: true, camera: 'modern' }), 'A.', 'Modern alone still adds nothing');
  assert.doesNotMatch(sd({ on: true, aperture: 'f/4', move: 'orbit' }), /for the whole clip/, 'a move is not held');
  assert.doesNotMatch(k('A.', { on: true, camera: 'super-8' }), /widescreen/, 'the Seedance shot words stay on Seedance');
  assert.doesNotMatch(k('A.', { on: true, aperture: 'f/4' }), /Frame the shot exactly/);
  // Wan and others: unchanged.
  assert.doesNotMatch(renderLook('A.', cleanLook({ on: true, focal: 85 }), { kind: 'video', memo: memos.wan }), /FRAMING/);
  // The panel line "85 mm → head and shoulders".
  assert.equal(lookForClient({ framing: true }).focalShots['85'], 'head and shoulders');
  assert.deepEqual(lookForClient().focalShots, {}, 'FRAMING held: no shot-size line in the panel');
});

test('block mode: title-case labels end a block; a shot size alone is enough for FRAMING', async () => {
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const p = renderLook('Camera: locked.\nSound: room tone.', cleanLook({ move: 'orbit' }), { kind: 'video', memo: memos.kling });
  assert.match(p, /^Camera: locked\. Camera orbits around the subject in a smooth arc\.\nSound: room tone\.$/);
  const note = renderLook('CAMERA Static.\nNote: she smiles.\n\nSCENE Shop.', cleanLook({ move: 'orbit' }), { kind: 'video', memo: memos.kling });
  assert.match(note, /^CAMERA Static\.\nNote: she smiles\. Camera orbits around the subject in a smooth arc\.\n\nSCENE Shop\.$/);
  const klingF = { ...memos.kling, look: { ...memos.kling.look, framing: true } };
  assert.match(renderLook('A woman.', cleanLook({ shot: 'close-up' }), { kind: 'video', memo: klingF }), /^FRAMING Face close-up\./m);
  assert.equal(renderLook('A cup.', cleanLook({ shot: 'insert' }), { kind: 'video', memo: klingF }), 'A cup.');
});

test('Phone from a start frame, JSON prompt: the camera key comes first', async () => {
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const j = JSON.parse(renderLook('{"scene":"a woman"}', cleanLook({ camera: 'phone' }), { kind: 'video', memo: memos.kling, framed: true }));
  assert.deepEqual(Object.keys(j), ['camera', 'scene', 'tech']);
  assert.match(j.camera, /^Handheld\. The video is filmed on a phone/);
  const own = JSON.parse(renderLook('{"scene":"a woman","camera":"static"}', cleanLook({ camera: 'phone' }), { kind: 'video', memo: memos.kling, framed: true }));
  assert.deepEqual(Object.keys(own), ['scene', 'camera', 'tech'], 'the user\'s own camera key stays where it is');
});

test('close shots hold the framing (docs/ux/46 §9)', async () => {
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const k = (l) => renderLook('A woman.', cleanLook(l), { kind: 'video', memo: memos.kling });
  assert.match(k({ on: true, focal: 135 }), /^CAMERA The camera never moves back and never zooms out\. The framing is identical from the first frame to the last\.$/m);
  assert.doesNotMatch(k({ on: true, focal: 85, move: 'push-in' }), /never moves back/, 'not with a camera move');
  assert.doesNotMatch(renderLook('CAMERA Slow dolly out.', cleanLook({ on: true, focal: 135 }), { kind: 'video', memo: memos.kling }), /never moves back/, 'not with the user\'s own CAMERA');
  assert.doesNotMatch(renderLook('{"camera":"slow dolly out"}', cleanLook({ on: true, focal: 135 }), { kind: 'video', memo: memos.kling }), /never moves back/);
  assert.doesNotMatch(renderLook('FRAMING Medium shot.', cleanLook({ on: true, focal: 135 }), { kind: 'video', memo: memos.kling }), /never moves back/, 'not with the user\'s own FRAMING');
  assert.doesNotMatch(k({ on: true, focal: 50 }), /never moves back/);
});

test('person / object / not set (docs/ux/50 §4, 51 §3): focal default follows the subject', async () => {
  const { subjectOf, objectsFirstLine } = await import('../src/subject-words.js');
  const memos = Object.fromEntries(loadMemos().map((m) => [m.id, m]));
  const k = (p, l) => renderLook(p, cleanLook(l), { kind: 'video', memo: memos.kling, ratio: '16:9' });
  // Rules.
  assert.equal(subjectOf('A woman at a bar.'), 'person');
  assert.equal(subjectOf('Her face.'), 'person');
  assert.equal(subjectOf("A bartender's hand pours a cocktail into the glass."), 'object', 'docs/ux/53: a possessive person + object word → object');
  assert.equal(subjectOf('A hand pours into the glass on the counter.'), 'object');
  assert.equal(subjectOf('The woman sits at the wooden counter of the ramen shop with the bowl in front of her. She lifts noodles from the bowl with chopsticks.'), 'person', 'docs/ux/53: person first, then a prop');
  assert.equal(subjectOf('A glass of whisky stands on the counter; a woman reaches for it.'), 'object', 'object word first');
  assert.equal(subjectOf('The camera pushes in on a woman at the bar.'), 'person', '"camera" is not an object word');
  assert.equal(subjectOf('A quiet street at night.'), 'none');
  assert.equal(subjectOf('A rocks glass with ice on the counter.'), 'object', 'object words alone: object');
  assert.equal(subjectOf('SCENE Bar.\n\nOBJECTS\nThe @Image1 rocks glass with one large ice cube.\n\nACTION A woman pours.'), 'object', 'rule 1: OBJECTS first line');
  assert.equal(subjectOf('SCENE Bar.\n\nOBJECTS\nA woman in a yellow coat.\n\nBACKGROUND Bottles.'), 'person');
  assert.equal(subjectOf('{"objects": ["a perfume bottle"], "scene": "a woman holds it"}'), 'object');
  assert.equal(objectsFirstLine('OBJECTS A red mug.\nSTYLE Soft.'), 'A red mug.');
  assert.equal(subjectOf('She pours.', ['character']), 'person', 'rule 2');
  assert.equal(subjectOf('She pours into the glass.', ['object']), 'object', 'rule 3');
  assert.equal(subjectOf('A woman holds the glass.', ['character', 'object']), 'none', 'both kinds');
  assert.equal(subjectOf('A woman.', ['place']), 'person', 'a place Element is not a subject');
  // Prompt words.
  assert.match(k('A woman.', { on: true, focal: 85, subject: 'person' }), /^FRAMING Head-and-shoulders shot\./m);
  assert.match(k('A woman.', { on: true, focal: 85 }), /^FRAMING Head-and-shoulders shot\./m, 'no subject sent (older clients): person');
  const obj = k('The glass.', { on: true, focal: 85, subject: 'object' });
  assert.match(obj, /^FRAMING Close product shot of the main object\. It takes three quarters of the frame height\./m);
  assert.match(obj, /never moves back/, 'hold line on a close object shot');
  assert.match(k('The glass.', { on: true, focal: 50, subject: 'object' }), /^FRAMING The main object takes about half of the frame height\./m);
  assert.doesNotMatch(k('The glass.', { on: true, focal: 50, subject: 'object' }), /never moves back/);
  const none = k('A hand pours into the glass.', { on: true, focal: 85, subject: 'none' });
  assert.doesNotMatch(none, /FRAMING|never moves back/);
  assert.match(k('X.', { on: true, focal: 85, subject: 'none', shot: 'waist' }), /^FRAMING Waist-up shot\./m, 'a shot size set elsewhere still wins');
  assert.equal(cleanLook({ on: true, focal: 85, subject: 'robot' }).subject, null);
  const client = lookForClient({ framing: true });
  assert.equal(client.focalObjects[85], 'about three quarters of the frame');
  assert.ok(client.subjectWords.person.includes('woman') && client.subjectWords.object.includes('glass'));
});

test('depth of field from the optics (5.12): shot size, focal, aperture, frame size; focus inside the author\'s Framing line', async () => {
  const { blurShare, dofLevel, shotFromText, renderLook: rl, cleanLook: cl, DOF_PLACE } = await import('../src/look.js');
  const lvl = (o) => dofLevel(blurShare(o)).id;
  assert.equal(lvl({ focal: 50, n: 1.4, shot: 'waist' }), 'soft');
  assert.equal(lvl({ focal: 50, n: 4, shot: 'waist' }), 'slight');
  assert.equal(lvl({ focal: 50, n: 11, shot: 'waist' }), 'sharp');
  assert.equal(lvl({ focal: 85, n: 1.4, shot: 'face' }), 'dissolved');
  assert.equal(lvl({ focal: 24, n: 1.4, shot: 'full' }), 'slight');
  assert.ok(blurShare({ focal: 85, n: 1.4, shot: 'waist' }) > blurShare({ focal: 50, n: 1.4, shot: 'waist' }), 'same frame, longer focal: more blur');
  assert.ok(blurShare({ focal: 50, n: 1.4, shot: 'waist', camera: 'phone' }) < 0.25, 'a phone barely blurs');
  assert.equal(shotFromText('Subject: x\nFraming: CLOSE-UP, 85mm, head and shoulders'), 'head-shoulders');
  assert.equal(shotFromText('Framing: waist-up shot'), 'waist');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const txt = '@Image1 is the woman. @Image2 is the ramen shop.\nSubject: the woman.\nFraming: waist-up shot, central composition.\nCamera: eye-level, locked-off.\nSound: ambience.';
  const out = rl(txt, cl({ on: true, camera: 'modern', focal: 50, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.match(out, /^Framing: waist-up shot, central composition\. Top edge of the frame just above the head, bottom edge at the waist\.[^\n]* The camera is about 2 metres from the subject\. Aperture wide open, thin focus: .* out-of-focus background\.$/m, 'in the author\'s Framing line, after the frame edges, with the place line (references named)');
  assert.doesNotMatch(out, /^FOCUS /m);
  assert.ok(!rl('A woman eats.', cl({ on: true, focal: 50, aperture: 'f/1.4' }), { kind: 'video', memo }).includes(DOF_PLACE), 'no references, no place line');
  const close = rl(txt.replace('waist-up shot', 'head-and-shoulders shot'), cl({ on: true, camera: 'modern', focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.match(close, /^Framing: close-up.*very thin focus/m, 'the author\'s frame decides the blur, not the focal default');
});

test('optics (5.12): camera distance from frame + focal, bokeh shape per lens only when the background is soft', async () => {
  const { cameraDistance, renderLook: rl, cleanLook: cl } = await import('../src/look.js');
  assert.equal(cameraDistance({ focal: 85, shot: 'head-shoulders' }), 2);
  assert.equal(cameraDistance({ focal: 24, shot: 'waist' }), 1);
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const txt = 'A.\nScene: warm bulbs on the wall behind her.\nFraming: head-and-shoulders shot.';
  assert.doesNotMatch(rl('A.\nFraming: head-and-shoulders shot.', cl({ on: true, lens: 'anamorphic', focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo }), /vertical ovals/, 'no lights in the scene: no bokeh shape of lights (Codex x94)');
  assert.match(rl(txt, cl({ on: true, lens: 'anamorphic', focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo }), /tall vertical ovals/);
  assert.match(rl(txt, cl({ on: true, lens: 'vintage-prime', focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo }), /cat's-eye/);
  assert.doesNotMatch(rl(txt, cl({ on: true, lens: 'anamorphic', focal: 85, aperture: 'f/11' }), { kind: 'video', memo }), /vertical ovals/, 'sharp background: no bokeh to shape');
  assert.doesNotMatch(rl('A.', cl({ on: true, aperture: 'f/1.4' }), { kind: 'video', memo }), /metres from/, 'no focal chosen: no distance');
});

test('the author\'s framing already describes the focus: only the missing parts are added (5.12, 6.12)', async () => {
  const { renderLook: rl, cleanLook: cl } = await import('../src/look.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const out = rl('A.\nFraming: head-and-shoulders shot; the lanterns behind her melt into soft red discs, out of focus.\nCamera: locked-off.', cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo });
  // 6.12: their focus wording stays; the distance and the tested level sentence are added (12.06: scene words alone
  // blurred less than with the level sentence).
  assert.match(out, /melt into soft red discs, out of focus\.[^\n]*The camera is about 2 metres from the subject\. Aperture wide open/);
  assert.equal((out.match(/Aperture wide open/g) || []).length, 1);
  const out2 = rl('A.\nFraming: head-and-shoulders shot, the camera about 2 metres from her.', cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.match(out2, /Aperture wide open/);
  assert.doesNotMatch(out2, /The camera is about 2 metres from the subject/, 'their distance kept, ours not repeated');
});

test('auto-directed prompt: the engine adds only the parts it leaves out (5.12, 6.12)', async () => {
  const { renderLook: rl, cleanLook: cl } = await import('../src/look.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const txt = 'A.\nFraming: head-and-shoulders shot; the kitchen softens into smooth shapes.\nCamera: locked-off.';
  assert.equal((rl(txt, cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo }).match(/Aperture wide open/g) || []).length, 1, 'their words kept, the level sentence once');
  assert.doesNotMatch(rl('A.\nFraming: head-and-shoulders shot; thin focus, the kitchen softens.\nCamera: locked-off.', cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo }), /Aperture wide open/, 'a tested level phrase already there: none added');
  // 6.12: an Auto-direct prompt that says nothing about the focus gets the engine's wording; one that does, only the gaps.
  assert.match(rl('A woman eats.', cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo, directed: true }), /Aperture wide open/);
  const dir = rl('References: @image2 defines the shop.\nFraming: Head-and-shoulders shot from two metres away. She is sharp; the shelves and the lamps melt into soft shapes.\nCamera: locked-off.', cl({ on: true, lens: 'anamorphic', focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo, directed: true, placeTag: '@image2' });
  assert.doesNotMatch(dir, /The camera is about/);
  assert.match(dir, /Aperture wide open, very thin focus/, 'the tested level sentence beside Auto-direct\'s own words (12.06)');
  assert.match(dir, /Top edge of the frame at the top of the hair, bottom edge just below the shoulders\./, 'frame edges added');
  assert.match(dir, /tall vertical ovals/, 'bokeh shape added');
  assert.match(dir, /@image2 is the place: .*out-of-focus background\./, 'place line by its tag');
  assert.match(rl('A woman eats.', cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo }), /Aperture wide open/);
});

test('frame edges for every shot size: panel or named size, author edges kept, panel wins (6.12)', async () => {
  const { renderLook: rl, cleanLook: cl, framingConflict } = await import('../src/look.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const r = (txt, look) => rl(txt, cl({ on: true, ...look }), { kind: 'video', memo });
  // Named in the text without edges (the 12.04 case: "fill the frame" is not an edge).
  assert.match(r('A.\nFraming: head-and-shoulders close-up. Her face and shoulders fill the frame.', { aperture: 'f/4' }), /fill the frame\. Top edge of the frame at the top of the hair, bottom edge just below the shoulders\./);
  // Panel size, author line without a size.
  assert.match(r('A.\nFraming: central composition.', { shot: 'face', aperture: 'f/4' }), /central composition\. Top edge of the frame at the hairline, bottom edge just below the chin\./);
  // The author wrote the edges: nothing added.
  const own = r('A.\nFraming: tight shot, top edge at her eyebrows, bottom edge at the chin.', { shot: 'face', aperture: 'f/4' });
  assert.doesNotMatch(own, /hairline/);
  // Panel against text: the panel's size replaces the text's words, and the person is told.
  const both = r('A.\nFraming: waist-up shot, central composition.', { shot: 'head-shoulders', aperture: 'f/4' });
  assert.match(both, /^Framing: close-up, central composition\. Top edge of the frame at the top of the hair, bottom edge just below the shoulders\./m);
  assert.match(framingConflict('Framing: waist-up shot.', { shot: 'head-shoulders', aperture: 'f/4' }), /prompt says "waist up", the camera panel "head and shoulders"/);
  assert.equal(framingConflict('Framing: waist-up shot.', { shot: 'waist', aperture: 'f/4' }), null);
  // An object as the subject: no person edges.
  assert.doesNotMatch(r('The glass.\nFraming: close-up of the glass.', { subject: 'object', focal: 85, aperture: 'f/4' }), /bottom edge at mid-chest/);
});

test('reference roles and background zones (6.12)', async () => {
  const { placeTagOf, cleanRoles, opticsBrief, cleanLook: cl, renderLook: rl } = await import('../src/look.js');
  assert.equal(placeTagOf('@Image1 is the woman. @Image2 is the ramen shop.'), '@Image2');
  assert.equal(placeTagOf('@image1 defines the woman. @image2 defines the cocktail bar, its shelves.'), '@image2');
  assert.equal(placeTagOf('@Image1 is the woman.'), null);
  assert.equal(placeTagOf('Subject: The woman from @image1, in a white T-shirt.\nAction: she sits at the counter.\nReferences: @image2 is the place: the ramen shop\'s layout and materials; do not use the people in it.'), '@image2', 'role-bound character in Subject, place in References after it (12.22)');
  assert.equal(placeTagOf('anything', { image3: 'place' }), '@image3', 'a role set in the studio wins');
  assert.deepEqual(cleanRoles({ '@image1': 'character', image2: 'place', '@x y': 'place', '@image3': 'boss' }), { '@image1': 'character', '@image2': 'place' });
  const brief = opticsBrief(cl({ on: true, focal: 85, aperture: 'f/1.4' }), 'Framing: waist-up shot', 'seedance');
  assert.ok(brief.background_zones && /slight/.test(brief.background_zones.near) && /very strong/.test(brief.background_zones.far), 'near blurs less than far');
  assert.equal(opticsBrief(cl({ on: true, focal: 24, aperture: 'f/11' }), '', 'seedance').background_zones, undefined, 'one zone: none listed');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const out = rl('@Image1 is the woman. @Image2 is the ramen shop.\nFraming: head-and-shoulders shot.', cl({ on: true, focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo, placeTag: '@Image2' });
  assert.match(out, /@Image2 is the place: it keeps its layout, materials and colours, but in this shot it is the out-of-focus background\./);
});

test('Codex x90: swap in JSON and multi-line framing, role-only place, own FOCUS block, no false focus matches', async () => {
  const { renderLook: rl, cleanLook: cl } = await import('../src/look.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const look = (l) => cl({ on: true, ...l });
  const j = JSON.parse(rl(JSON.stringify({ scene: 'a shop', framing: 'waist-up shot, centred' }), look({ shot: 'face', aperture: 'f/4' }), { kind: 'video', memo }));
  assert.match(j.framing, /^face close-up, centred\. Top edge of the frame at the hairline/);
  const ml = rl('A.\nFraming: centred,\nwaist-up shot.\nCamera: still.', look({ shot: 'face', aperture: 'f/4' }), { kind: 'video', memo });
  assert.match(ml, /face close-up\./); assert.doesNotMatch(ml, /waist-up/);
  const role = rl('A woman eats.\nFraming: head-and-shoulders shot.', look({ focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo, placeTag: '@image2' });
  assert.match(role, /@image2 is the place/, 'a place from the roles needs no reference words in the text');
  const own = rl('A.\nFraming: head-and-shoulders shot.\nFocus: her eyes are sharp, the camera two metres away.', look({ focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.doesNotMatch(own, /The camera is about 2 metres/, 'their FOCUS block keeps its distance');
  assert.ok((own.match(/Aperture wide open/g) || []).length <= 1, 'never twice');
  const room = rl('A.\nScene: a three-metre room with sharp-edged shelves and vinyl discs.\nFraming: head-and-shoulders shot.', look({ focal: 85, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.match(room, /The camera is about 2 metres from the subject\. Aperture wide open/);
});

test('12.06: no place line without a place among the references', async () => {
  const { renderLook: rl, cleanLook: cl } = await import('../src/look.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const bar = rl('@Image1 is the woman.\nScene: a dim cocktail bar.\nFraming: waist-up shot.', cl({ on: true, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.doesNotMatch(bar, /is the place|place from the references/);
  const shop = rl('@Image1 is the woman. @Image2 is the ramen shop.\nFraming: waist-up shot.', cl({ on: true, aperture: 'f/1.4' }), { kind: 'video', memo });
  assert.match(shop, /@Image2 is the place: .*out-of-focus background\./);
});

test('dry run 12.07: a counter edge at the bottom of the frame is not a frame edge', async () => {
  const { renderLook: rl, cleanLook: cl } = await import('../src/look.js');
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const out = rl('A.\nFraming: Waist-up medium shot. The counter edge runs level across the bottom of the frame at her waist.', cl({ on: true, aperture: 'f/4' }), { kind: 'video', memo });
  assert.match(out, /at her waist\. Top edge of the frame just above the head, bottom edge at the waist\./);
});

test('Seedance names head and shoulders one step tighter; Kling keeps the common ladder (12.28)', () => {
  assert.match(shotEdges('head-shoulders', 'seedance'), /just below the shoulders/);
  assert.match(shotEdges('head-shoulders', 'kling'), /mid-chest/);
  assert.match(shotEdges('waist', 'seedance'), /at the waist/);
  const e = framingEdges('Head-and-shoulders shot, central composition.', { on: true }, 'seedance');
  assert.equal(e.swap.to, 'close-up');
  assert.equal(framingEdges('Head-and-shoulders shot.', { on: true }, 'kling').swap, null);
});

test('Seedance: "head-and-shoulders close-up" from Astra also becomes "close-up" (12.28 Studio run)', () => {
  const e = framingEdges('Head-and-shoulders close-up, central composition.', { on: true }, 'seedance');
  assert.equal('Head-and-shoulders close-up, central composition.'.replace(e.swap.from, e.swap.to), 'close-up, central composition.');
  assert.equal(framingEdges('Close-up of her face and shoulders.', { on: true }, 'seedance').swap, null);
});

test('Seedance: Astra\'s own edges stay, only the head-and-shoulders name is tightened (12.28 Studio run)', () => {
  const memo = loadMemos().find((m) => m.id === 'seedance');
  const p = 'Subject: The woman.\nFraming: Head-and-shoulders close-up, central composition. Top edge of the frame at the top of the hair, bottom edge just below the shoulders.\nCamera: Eye-level.';
  const out = renderLook(p, cleanLook({ on: true, camera: 'modern', lens: 'clean', aperture: 'f/1.4' }), { kind: 'video', memo, directed: true });
  assert.match(out, /^Framing: close-up, central composition\. Top edge of the frame at the top of the hair, bottom edge just below the shoulders\./m);
  assert.equal((out.match(/Top edge of the frame/g) || []).length, 1, 'no second set of edges');
});
