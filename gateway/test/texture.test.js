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

test('texture: 35 mm grain at 480p is weaker, not coarser (a clump is smaller than a pixel)', () => {
  const amp = (h) => Number(textureGraph('35mm', 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }).graph.match(/noise=c0s=(\d+)/)[1]);
  assert.ok(amp(480) < amp(720), `480p ${amp(480)} < 720p ${amp(720)}`);
});

test('texture: digital noise (Modern, Phone) — per pixel, shadows, more at night, no film effects', async () => {
  const { textureProfile, TEXTURE_OFF_BY_DEFAULT } = await import('../src/texture.js');
  assert.ok(TEXTURE_OFF_BY_DEFAULT.includes('noise'));
  const p = textureProfile('noise', 60, { lens: 'anamorphic', stock: 'night' });
  assert.equal(p.grain, null); assert.equal(p.halation, null); assert.equal(p.streak, null); assert.equal(p.vignette, 0);
  assert.ok(p.noise.amp > textureProfile('noise', 60).noise.amp && textureProfile('noise', 60, { stock: 'day' }).noise.amp < textureProfile('noise', 60).noise.amp);
  const g = textureGraph('noise', 60, info).graph;
  assert.match(g, /lut2=c0='clip\(x\+\(y-126\)\*\(0\.25\+1\.6\*/);
  const src = path.join(tmp, 'src.mp4');
  if (!fs.existsSync(src)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src]);
  const dst = path.join(tmp, 'noise.mp4');
  await applyTexture(src, dst, 'noise', 60, info);
  assert.equal((await videoInfo(dst)).width, 640);
});

test('texture: digital noise is weaker on a smaller picture, not coarser', () => {
  const amp = (h) => Number(textureGraph('noise', 60, { width: Math.round(h * 16 / 9), height: h, fps: 24 }).graph.match(/noise=c0s=(\d+)/)[1]);
  assert.ok(amp(480) < amp(720) && amp(720) < amp(1080));
});
