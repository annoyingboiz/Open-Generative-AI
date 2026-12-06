import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { textureGraph, applyTexture, TEXTURE_PRESETS } from '../src/texture.js';
import { videoInfo } from '../src/video-upscale.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dz-tex-'));
const info = { width: 640, height: 360, fps: 24 };

test('texture: nothing at strength 0 or for an unknown preset; strength scales the effects', () => {
  assert.equal(textureGraph('vhs', 0, info), null);
  assert.equal(textureGraph('modern', 60, info), null);
  assert.equal(textureGraph('16mm', 60, null), null);
  const noise = (g) => Number(/noise=c0s=([\d.]+)/.exec(g.graph)[1]);
  assert.ok(noise(textureGraph('16mm', 100, info)) > noise(textureGraph('16mm', 60, info)));
  assert.ok(noise(textureGraph('16mm', 30, info)) < noise(textureGraph('16mm', 60, info)));
});

test('texture: every preset renders a playable video with the sound kept', async () => {
  const src = path.join(tmp, 'src.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
  for (const preset of TEXTURE_PRESETS) {
    const dst = path.join(tmp, `${preset}.mp4`);
    await applyTexture(src, dst, preset, 60, info);
    const i = await videoInfo(dst);
    assert.equal(i.width, 640, preset);
    assert.equal(i.height, 360, preset);
    assert.ok(i.duration > 0.8 && i.duration < 1.3, `${preset}: ${i.duration}`);
    assert.equal(i.audio, true, `${preset}: sound kept`);
    assert.ok(Math.abs(i.fps - 24) < 0.5, `${preset}: frame rate kept`);
  }
});

test('texture profiles: grain follows the frame size and the stock, video has none, one vignette, streaks on film only', async () => {
  const { textureProfile } = await import('../src/texture.js');
  const g = (p, mods) => textureProfile(p, 60, mods).grain;
  assert.ok(g('35mm').size < g('16mm').size && g('16mm').size < g('8mm').size, 'clumps grow as the frame shrinks');
  const seen = (x) => x.amp * Math.sqrt(x.size); // bigger clumps read stronger at the same σ
  assert.ok(seen(g('35mm')) < seen(g('16mm')) && seen(g('16mm')) < seen(g('8mm')));
  assert.ok(g('35mm', { stock: 'night' }).amp > g('35mm').amp && g('35mm', { stock: 'day' }).amp < g('35mm').amp, 'fast stock coarser, daylight finer');
  for (const v of ['dv', 'vhs']) {
    const p = textureProfile(v, 60, { lens: 'anamorphic', glow: 'diffusion' });
    assert.equal(p.grain, null, `${v}: tape noise, no film grain`);
    assert.equal(p.halation, null, `${v}: no film halation`);
    assert.equal(p.streak, null, `${v}: anamorphic on a camcorder is an adapter, no cinema streak`);
  }
  assert.deepEqual(textureProfile('35mm', 60, { glow: 'diffusion' }).halation, textureProfile('35mm', 60).halation, 'the filter glow is the prompt\'s, never doubled here');
  assert.equal(textureProfile('35mm', 60, { lens: 'vintage-prime' }).mist, null, 'vintage glow too');
  assert.equal(textureProfile('35mm', 60).mist, null);
  assert.equal(textureProfile('35mm', 60, { lens: 'anamorphic' }).streak.tint, 'blue');
  assert.equal(textureProfile('35mm', 60, { lens: 'vintage-anamorphic' }).streak.tint, 'amber');
  assert.equal(textureProfile('8mm', 60).vignette, 0.55, 'camera vignette: only here, never in the prompt');
  assert.equal(textureProfile('16mm', 60).vignette, 0.3);
  assert.equal(textureProfile('8mm', 60, { lens: 'vintage-prime' }).vignette, 0.55, 'the stronger of camera and lens, not both');
  assert.equal(textureProfile('35mm', 60).vignette, 0);
  assert.equal(textureProfile('35mm', 60, { lens: 'fisheye', glow: 'x', stock: 'y' }).streak, null, 'unknown parts ignored');
});

test('texture: profiles with look parts render', async () => {
  const src = path.join(tmp, 'src.mp4');
  if (!fs.existsSync(src)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src]);
  for (const [preset, mods] of [['35mm', { lens: 'anamorphic', glow: 'diffusion', stock: 'night' }], ['16mm', { lens: 'vintage-prime', stock: 'day' }], ['8mm', { lens: 'vintage-anamorphic' }], ['dv', { glow: 'diffusion' }], ['vhs', { lens: 'anamorphic' }]]) {
    const dst = path.join(tmp, `${preset}-mods.mp4`);
    await applyTexture(src, dst, preset, 60, info, { mods });
    const i = await videoInfo(dst);
    assert.equal(i.width, 640, preset);
    assert.ok(Math.abs(i.fps - 24) < 0.5, `${preset}: frame rate kept`);
  }
});

test('texture: grain is strongest in the mid-tones', () => {
  const g = textureGraph('35mm', 60, info).graph;
  assert.match(g, /lut2=c0='clip\(x\+\(y-126\)\*0\.6\*\(0\.3\+2\.8\*/);
  assert.match(g, /color=c=0x808080/);
});

test('texture: 8mm returns to an NTSC rate exactly; the anamorphic point mask works on a small copy', () => {
  assert.match(textureGraph('8mm', 60, { width: 1280, height: 720, fps: 23.98 }).graph, /fps=24000\/1001\[out\]/);
  const g = textureGraph('35mm', 60, { width: 3840, height: 2160, fps: 24 }, { lens: 'anamorphic' }).graph;
  assert.match(g, /scale=640:360:flags=area,lut=y=/);
  assert.equal((g.match(/erosion/g) || []).length, 6, 'a fixed number of passes, whatever the size');
});

test('texture: film grain has the same strength at 720p, 1080p and 4K (it grew ×3 with the picture: atlas 09)', () => {
  for (const preset of ['35mm', '16mm', '8mm']) {
    const amp = (h) => Number(textureGraph(preset, 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }).graph.match(/noise=c0s=(\d+)/)[1]);
    assert.equal(amp(1080), amp(720), `${preset} 1080p`);
    assert.equal(amp(2160), amp(720), `${preset} 4K`);
  }
  const clump = (h) => /color=c=0x808080:s=(\d+)x(\d+)/.exec(textureGraph('16mm', 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }).graph).slice(1).map(Number);
  assert.deepEqual(clump(2160), clump(720), 'clumps are a share of the frame: the same grain grid at any size');
});

test('texture: halation by format (none on 35 mm, strong on 16 mm, Super 8 between), more on fast stock; tape noise is not per pixel', async () => {
  const { textureProfile } = await import('../src/texture.js');
  const h = (p, mods) => textureProfile(p, 60, mods).halation.opacity;
  assert.ok(h('35mm') < h('8mm') && h('8mm') < h('16mm'));
  assert.ok(h('16mm', { stock: 'night' }) > h('16mm') && h('16mm', { stock: 'day' }) < h('16mm'));
  for (const v of ['dv', 'vhs']) {
    const g = textureGraph(v, 60, info).graph;
    assert.doesNotMatch(g, /,noise=c0s=[\d.]+:c0f=t:c1s=[\d.]+:c1f=t:c2s=[\d.]+:c2f=t,drawgrid|unsharp=[^,]+,noise=/, `${v}: no per-pixel noise on the picture`);
    assert.ok(textureProfile(v, 60).tape.size > 1.5, `${v}: clumps`);
  }
  assert.ok(textureProfile('vhs', 60).tape.chroma > textureProfile('dv', 60).tape.chroma, 'VHS: strong colour noise');
  assert.match(textureGraph('vhs', 60, info).graph, /gblur=sigma=[\d.]+:sigmaV=[\d.]+:planes=6/, 'VHS colour smeared sideways');
});

test('texture: flicker in steps fine enough for 0.3 % (eq moves in ~3.6-level steps)', () => {
  assert.doesNotMatch(textureGraph('8mm', 60, info).graph, /eq=brightness/);
  assert.match(textureGraph('35mm', 60, info).graph, /hue=b='0\.02\*\(gt\(random\(1\),1-0\.045\)/);
  assert.match(textureGraph('8mm', 60, info).graph, /hue=b='0\.0915\*\(random\(1\)\*2-1\)'/);
});

test('texture: Phone has its own, weaker and smoother sensor noise than Modern', async () => {
  const { textureProfile } = await import('../src/texture.js');
  const { textureModsOf } = await import('../src/look.js');
  assert.deepEqual(textureModsOf({ camera: 'phone' }), { lens: null, stock: null, digital: 'phone' });
  assert.equal(textureModsOf({ camera: 'modern' }), null);
  const phone = textureProfile('noise', 60, { digital: 'phone' }).noise;
  const modern = textureProfile('noise', 60).noise;
  assert.ok(phone.amp < modern.amp && phone.blur > modern.blur);
  assert.equal(textureProfile('35mm', 60, { digital: 'phone' }).noise, null, 'film ignores it');
});

test('texture: digital noise (Modern, Phone) — per pixel, shadows, more at night, no film effects', async () => {
  const { textureProfile, TEXTURE_OFF_BY_DEFAULT } = await import('../src/texture.js');
  assert.ok(TEXTURE_OFF_BY_DEFAULT.includes('noise'));
  const p = textureProfile('noise', 60, { lens: 'anamorphic', stock: 'night' });
  assert.equal(p.grain, null); assert.equal(p.halation, null); assert.equal(p.streak, null);
  assert.ok(p.vignette > 0 && p.lens.vig > 0, 'a lens on a digital camera: its falloff (the lens pass), no film effects');
  assert.ok(p.noise.amp > textureProfile('noise', 60).noise.amp && textureProfile('noise', 60, { stock: 'day' }).noise.amp < textureProfile('noise', 60).noise.amp);
  const g = textureGraph('noise', 60, info).graph;
  assert.match(g, /lut2=c0='clip\(x\+\(y-126\)\*\(0\.25\+1\.6\*/);
  const src = path.join(tmp, 'src.mp4');
  if (!fs.existsSync(src)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src]);
  const dst = path.join(tmp, 'noise.mp4');
  await applyTexture(src, dst, 'noise', 60, info);
  assert.equal((await videoInfo(dst)).width, 640);
});

test('texture: digital noise reads the same at 720p and 4K; ARRI is its own, coarser and softer kind', async () => {
  const { textureProfile } = await import('../src/texture.js');
  const { textureModsOf, cleanLook } = await import('../src/look.js');
  assert.deepEqual(textureModsOf(cleanLook({ on: true, camera: 'modern', noise: 'arri' })), { lens: null, stock: null, digital: 'arri' });
  assert.equal(textureModsOf(cleanLook({ on: true, camera: 'film-35', noise: 'arri' })), null, 'film: grain, not sensor noise');
  const arri = textureProfile('noise', 60, { digital: 'arri' }).noise;
  const mirrorless = textureProfile('noise', 60).noise;
  assert.ok(arri.amp < mirrorless.amp && arri.clump > 1, 'ARRI: weaker, in clumps');
  const amp = (h) => Number(textureGraph('noise', 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }).graph.match(/noise=c0s=(\d+)/)[1]);
  assert.ok(amp(2160) > amp(720) * 2, 'per pixel: stronger on a bigger picture (finer), so the same once seen at one size');
  const clump = (h) => /color=c=0x808080:s=(\d+)x/.exec(textureGraph('noise', 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }, { digital: 'arri' }).graph)[1];
  assert.equal(clump(2160), clump(720), 'ARRI clumps: a share of the frame');
});

test('texture: digital noise is weaker on a smaller picture, not coarser', () => {
  const amp = (h) => Number(textureGraph('noise', 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }).graph.match(/noise=c0s=(\d+)/)[1]);
  assert.ok(amp(480) < amp(720) && amp(720) < amp(1080));
});

test('texture: the lens pass follows the f-number (atlas 07/10): falloff, veil, soft edges, barrel only on wide anamorphics', async () => {
  const { lensProfile, vignetteAngle, textureProfile } = await import('../src/texture.js');
  const L = (lens, n, extra = {}) => lensProfile({ lens, n, ...extra });
  assert.ok(L('clean', 1.4).vig > 0.6 && L('clean', 1.4).vig < 1.0, 'Clean wide open: 0.6–1 stop');
  assert.ok(L('clean', 4).vig <= 0.2 && L('clean', 8) === null, 'stopped down: next to nothing');
  assert.ok(L('vintage-prime', 1.4).veil > L('vintage-prime', 4).veil && L('vintage-prime', 4).veil > 0, 'veil fades as it stops down');
  assert.equal(L('clean', 1.4).veil, 0, 'modern glass: no veil');
  assert.ok(L('vintage-prime', 1.4).edge > L('vintage-prime', 4).edge);
  assert.ok(L('vintage-anamorphic', 4, { focal: 28 }).vig > 0.8, 'wide vintage anamorphic: ≈1 stop even at T4');
  assert.equal(L('anamorphic', 2.8, { focal: 28 }).barrel, 0.04);
  assert.equal(L('anamorphic', 2.8, { focal: 50 }).barrel, 0, 'no barrel from 40 mm');
  assert.equal(L('vintage-prime', 2.8, { focal: 24 }).barrel, 0, 'spherical vintage: none of its own (K35 ≈ Supreme)');
  assert.equal(L('clean', 2.8, { thorium: true }).thorium, false, 'thorium: vintage glass only');
  assert.ok(L('vintage-prime', 2.8, { coverage: true }).coverage);
  assert.equal(lensProfile({ lens: null }), null);
  assert.ok(Math.abs(vignetteAngle(1.1) - 0.4) < 1e-9 && vignetteAngle(0) === 0);
  assert.equal(textureProfile('noise', 60, { lens: 'vintage-prime', n: 2, noiseOff: true }).noise, null, 'lens only: no noise');
  assert.equal(textureProfile('noise', 10, { lens: 'vintage-prime', n: 2 }).vignette, textureProfile('noise', 100, { lens: 'vintage-prime', n: 2 }).vignette, 'the noise strength leaves the lens alone');
  const g = textureGraph('35mm', 60, info, { lens: 'vintage-anamorphic', n: 1.4, focal: 28, coverage: true, thorium: true }).graph;
  assert.match(g, /lenscorrection=k1=0\.04/);
  assert.match(g, /maskedmerge/);
  assert.match(g, /blend=all_expr='A\*\(1-/);
  assert.match(g, /blend=all_mode=multiply/);
  assert.match(g, /colorchannelmixer=rr=1:gg=0\.985:bb=0\.9/);
  const src = path.join(tmp, 'src.mp4');
  if (!fs.existsSync(src)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src]);
  const dst = path.join(tmp, 'lens.mp4');
  await applyTexture(src, dst, '8mm', 60, info, { mods: { lens: 'vintage-anamorphic', n: 1.4, focal: 28, coverage: true } });
  const i = await videoInfo(dst);
  assert.equal(i.width, 640);
  assert.ok(Math.abs(i.fps - 24) < 0.5);
});

test('the DV knee clips the highlights without lifting the mid tones (comparison 12.04)', async () => {
  const { dvKnee } = await import('../src/texture.js');
  const pts = (s) => dvKnee(s).split(' ').map((p) => p.split('/').map(Number));
  for (const [x, y] of pts(1)) if (x <= 0.6) assert.ok(Math.abs(y - x) <= 0.02, `mid ${x} → ${y}`);
  const clip = pts(1).find(([, y]) => y >= 1)[0];
  assert.ok(clip >= 0.85 && clip <= 0.9, `clips at ${clip}`);
  for (const [x, y] of pts(0.2)) assert.ok(Math.abs(y - x) <= 0.035, `weak strength stays near the diagonal: ${x} → ${y}`);
  for (let k = 0; k <= 20; k++) {
    const p = pts(k / 10);
    p.forEach(([x, y], i) => {
      assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, `in range at s=${k / 10}: ${x}/${y}`);
      if (i) assert.ok(x > p[i - 1][0] && y >= p[i - 1][1], `increasing at s=${k / 10}: ${p[i - 1]} → ${x}/${y}`);
    });
  }
  assert.ok(pts(0).every(([x, y]) => x === y), 'strength 0 is the identity');
});
