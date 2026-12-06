import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildApp } from '../src/app.js';
import { fal } from '../src/providers/fal.js';
import { atlas } from '../src/providers/atlas.js';
import { videoUpscaleBody, videoUpscalePrice, videoInfo, restoreAudio, extractAudio, providerPayload } from '../src/video-upscale.js';

let app;
let dataDir;
let tmp;
let admin;
let videoUrl;
const calls = { submit: [], upload: [], quote: [] };
const original = { falSubmit: fal.submit, falUpload: fal.upload, atlasQuote: atlas.quote, atlasUpload: atlas.upload, atlasSubmit: atlas.submit };
const cookieOf = (res) => { const raw = res.headers['set-cookie']; return (Array.isArray(raw) ? raw[0] : raw).split(';')[0]; };
function multipart(field, filename, mime, data) {
  const boundary = '----dz' + Date.now();
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
const mkVideo = (file, { w = 1280, h = 720, secs = 2, audio = true } = {}) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=${w}x${h}:rate=24:duration=${secs}`,
  ...(audio ? ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`, '-c:a', 'aac'] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-shortest', file]);

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vu-'));
  fal.submit = async (cfg, req) => { calls.submit.push(req); return { taskId: 'fal-ai/topaz/req-1' }; };
  fal.upload = async (cfg, f) => { calls.upload.push(['fal', f.name]); return { url: 'https://v3.fal.media/files/in.mp4', expiresAt: Date.now() + 86_400_000 }; };
  atlas.upload = async (cfg, f) => { calls.upload.push(['atlas', f.name]); return { url: 'https://atlas.example/in.mp4', expiresAt: Date.now() + 86_400_000 }; };
  atlas.quote = async (cfg, req) => { calls.quote.push(req); return { usd: 0.296, exact: true }; };
  atlas.submit = async (cfg, req) => { calls.submit.push(req); return { taskId: 'atlas-1' }; };
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-vu-'));
  app = await buildApp({
    host: '127.0.0.1', port: 0, studioUrl: 'http://127.0.0.1:9', dataDir, appSecret: 'test', sessionDays: 30, logLevel: 'error', startWorkers: false,
    providerEnv: { apimart: { apiKey: '', proxy: '' }, atlas: { apiKey: 'atlas-key', proxy: '' }, fal: { apiKey: 'fal-key', proxy: '' } },
  }, { logger: false });
  await app.ready();
  const setupCode = fs.readFileSync(path.join(dataDir, 'setup-code'), 'utf8').trim();
  const res = await app.inject({ method: 'POST', url: '/setup', payload: { username: 'admin', displayName: 'Admin', password: 'admin-pass-1', setupCode } });
  admin = cookieOf(res);
  const file = path.join(tmp, 'shot.mp4');
  mkVideo(file);
  const mp = multipart('file', 'shot.mp4', 'video/mp4', fs.readFileSync(file));
  videoUrl = (await app.inject({ method: 'POST', url: '/api/v1/upload_file', headers: { cookie: admin, ...mp.headers }, payload: mp.payload })).json().url;
});
after(async () => {
  fal.submit = original.falSubmit; fal.upload = original.falUpload;
  atlas.quote = original.atlasQuote; atlas.upload = original.atlasUpload; atlas.submit = original.atlasSubmit;
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
});

const info = { width: 1280, height: 720, duration: 5, fps: 24, frames: 120, audio: true };

test('each model gets the target in its own terms', () => {
  const t = videoUpscaleBody('fal', 'fal-ai/topaz/upscale/video', { tool_model: 'topaz-starlight-precise', video_url: 'v', target: '4k', fps: '60' }, info);
  assert.equal(t.model, 'Starlight Precise 2.5');
  assert.equal(t.upscale_factor, 3);
  assert.equal(t.target_fps, 60);
  assert.equal(t.H264_output, true);
  assert.equal(videoUpscaleBody('fal', 'fal-ai/seedvr/upscale/video', { video_url: 'v', target: '2k' }, info).target_resolution, '1440p');
  assert.throws(() => videoUpscaleBody('fal', 'fal-ai/flashvsr/upscale/video', { video_url: 'v', target: '1080p' }, info), /Unknown/, 'FlashVSR: fal took it down');
  const bp = videoUpscaleBody('atlas', 'byteplus/video/upscaler', { video_url: 'v', target: '4k', tool_version: 'professional', scene: 'ugc' }, info);
  assert.equal(bp.resolution, '4k');
  assert.equal(bp.scene, undefined, 'scene only for standard');
  assert.equal(videoUpscaleBody('atlas', 'tencent/video/upscaler', { video_url: 'v', target: '2k', style: 'restore' }, info).template, 'restore-2k');
  assert.equal(videoUpscaleBody('atlas', 'tencent/video/upscaler', { video_url: 'v', target: '4k', style: 'live-action-smallface' }, info).template, 'live-action-smallface-4k');
  assert.equal(videoUpscaleBody('atlas', 'tencent/video/upscaler', { video_url: 'v', target: '4k' }, info).template, 'seedance2-enhance-4k');
  assert.equal(videoUpscaleBody('atlas', 'tencent/video/upscaler', { video_url: 'v', target: '4k' }, info).resolution, '4k');
  assert.equal(videoUpscaleBody('atlas', 'tencent/video/upscaler', { video_url: 'v', target: '2k' }, info).resolution, '1440p');
  assert.equal(videoUpscaleBody('atlas', 'tencent/video/upscaler', { video_url: 'v', target: '4k' }, { ...info, fps: 23.976 }).fps, 24, 'a whole number, the source rate');
  assert.throws(() => videoUpscaleBody('atlas', 'google/gemini-omni-1.2-flash/video-upscale', { video_url: 'v', target: '2k' }, info), /can't make 2K/);
  const gm = videoUpscaleBody('atlas', 'google/gemini-omni-1.2-flash/video-upscale', { video_url: 'v', target: '4k' }, info);
  assert.equal(gm.video, 'v');
  assert.throws(() => videoUpscaleBody('fal', 'fal-ai/topaz/upscale/video', { tool_model: 'seedvr2', video_url: 'v' }, info), /Unknown/);
  assert.throws(() => videoUpscaleBody('atlas', 'atlascloud/video-upscaler', { video_url: 'v', target: '2k' }, { ...info, fps: 60 }), /30 fps/);
  assert.throws(() => videoUpscaleBody('atlas', 'atlascloud/video-upscaler', { video_url: 'v', target: '2k' }, { ...info, duration: 30 }), /23 s/);
  assert.equal(videoUpscaleBody('atlas', 'atlascloud/video-upscaler', { video_url: 'v', target: '1080p' }, { ...info, duration: 30 }).target_resolution, '1080p');
  assert.throws(() => videoUpscaleBody('atlas', 'google/gemini-omni-1.2-flash/video-upscale', { video_url: 'v', target: '4k' }, { ...info, duration: 20 }), /15 seconds/);
  assert.throws(() => videoUpscaleBody('atlas', 'google/gemini-omni-1.2-flash/video-upscale', { video_url: 'v', target: '4k' }, { ...info, width: 1000, height: 1000 }), /16:9/);
  assert.throws(() => videoUpscaleBody('fal', 'fal-ai/topaz/upscale/video', { video_url: 'v', target: '1080p' }, { ...info, width: 1920, height: 1080 }), /already/);
  assert.deepEqual(Object.keys(providerPayload(t)).filter((k) => ['tool_model', 'target'].includes(k)), []);
});

test('fal prices from the published rates', () => {
  const topaz = videoUpscalePrice('fal', 'fal-ai/topaz/upscale/video', { tool_model: 'topaz-starlight-precise', target: '4k' }, info);
  assert.equal(topaz.usd, 0.4); // above 1080p: $0.08/s × 5 s
  assert.equal(videoUpscalePrice('fal', 'fal-ai/topaz/upscale/video', { tool_model: 'topaz-starlight-precise', target: '4k', target_fps: 60 }, info).usd, 0.8);
  assert.equal(videoUpscalePrice('fal', 'fal-ai/topaz/upscale/video', { tool_model: 'topaz-starlight-precise', target: '4k' }, { ...info, fps: 60, frames: 300 }).usd, 0.8, 'a 60 fps source stays 60 fps');
  assert.equal(videoUpscalePrice('fal', 'fal-ai/topaz/upscale/video', { tool_model: 'topaz-gaia-2', target: '1080p' }, info).usd, 0.05);
  // SeedVR2: 3840×2160 × 120 frames × $0.001/MP
  assert.equal(videoUpscalePrice('fal', 'fal-ai/seedvr/upscale/video', { tool_model: 'seedvr2', target: '4k' }, info).usd, 0.995);
  assert.equal(videoUpscalePrice('atlas', 'byteplus/video/upscaler', { tool_model: 'byteplus', target: '4k' }, info), null);
});

test('video info and putting the sound back', async () => {
  const a = path.join(tmp, 'a.mp4');
  const b = path.join(tmp, 'b.mp4');
  mkVideo(a, { audio: true });
  mkVideo(b, { w: 1920, h: 1080, audio: false });
  const ia = await videoInfo(a);
  assert.equal(ia.width, 1280);
  assert.equal(ia.audio, true);
  assert.ok(ia.duration > 1.9 && ia.duration < 2.2);
  assert.equal((await videoInfo(b)).audio, false);
  const shortSound = path.join(tmp, 's.m4a');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', shortSound]);
  assert.equal(await restoreAudio(b, shortSound), true);
  const ib = await videoInfo(b);
  assert.equal(ib.audio, true);
  assert.equal(ib.width, 1920, 'picture untouched');
  assert.ok(ib.duration > 1.9, 'a short sound does not cut the picture');
  const ex = path.join(tmp, 'x.m4a');
  assert.equal(await extractAudio(a, ex), true);
  assert.equal(await extractAudio(path.join(tmp, 'b-noaudio.mp4'), path.join(tmp, 'y.m4a')), false);
});

test('quote and submit: fal priced here, Atlas quoted with its own copy of the video', async () => {
  const tools = (await app.inject({ method: 'GET', url: '/dz/api/tools', headers: { cookie: admin } })).json().tools;
  assert.ok(tools.videoUpscale.models.some((m) => m.id === 'seedvr2'));
  assert.ok(tools.videoUpscale.models.some((m) => m.id === 'byteplus'));
  let res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: admin }, payload: { endpoint: 'p/fal/fal-ai/topaz/upscale/video', body: { tool_model: 'topaz-proteus', video_url: videoUrl, target: '4k' } } });
  let price = res.json().price;
  assert.equal(price.usd, 0.16); // 2 s × $0.08
  assert.deepEqual(price.output, { width: 3840, height: 2160 });
  assert.equal(price.input.audio, true);
  res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: admin }, payload: { endpoint: 'p/atlas/byteplus/video/upscaler', body: { tool_model: 'byteplus', video_url: videoUrl, target: '4k' } } });
  assert.equal(res.json().needsCheck, true, 'a price check does not send the video by itself');
  assert.equal(res.json().info.input.width, 1280);
  assert.equal(calls.upload.length, 0);
  res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: admin }, payload: { endpoint: 'p/atlas/byteplus/video/upscaler', body: { tool_model: 'byteplus', video_url: videoUrl, target: '4k', check: true } } });
  price = res.json().price;
  assert.equal(price.usd, 0.296);
  assert.equal(calls.quote.at(-1).body.video_url, 'https://atlas.example/in.mp4');
  assert.equal(calls.quote.at(-1).body.scene, 'aigc');
  res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: admin }, payload: { endpoint: 'p/fal/fal-ai/topaz/upscale/video', body: { video_url: '/media/u/nope.mp4', target: '4k' } } });
  assert.match(res.json().problem, /Choose a video/);
  // Submit: provider gets no keys of ours; studio "upscale", sound noted for later.
  res = await app.inject({ method: 'POST', url: '/api/v1/p/atlas/byteplus/video/upscaler', headers: { cookie: admin }, payload: { tool_model: 'byteplus', video_url: videoUrl, target: '2k' } });
  assert.equal(res.statusCode, 200, res.body);
  const sent = calls.submit.at(-1);
  assert.equal(sent.kind, 'video');
  assert.equal(sent.body.video_url, 'https://atlas.example/in.mp4');
  assert.equal(sent.body.tool_model, undefined);
  assert.equal(calls.upload.filter(([p]) => p === 'atlas').length, 1, 'uploaded once, reused');
  const row = app.ctx.db.prepare('SELECT studio, kind, meta_json, est_cost_usd FROM generations WHERE id = ?').get(res.json().id);
  assert.equal(row.studio, 'upscale');
  assert.equal(JSON.parse(row.meta_json).upscale.audio, true);
  const audioName = JSON.parse(row.meta_json).upscale.audio_file;
  assert.match(audioName, /\.m4a$/);
  assert.ok(fs.existsSync(path.join(dataDir, 'upscale-audio', audioName)), 'the sound is kept with the job');
  // After the first check the video is at Atlas: later checks are automatic.
  res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: admin }, payload: { endpoint: 'p/atlas/byteplus/video/upscaler', body: { tool_model: 'byteplus', video_url: videoUrl, target: '1080p' } } });
  assert.equal(res.json().price.usd, 0.296);
  // A client can't plant its own upscale meta on other jobs.
  res = await app.inject({ method: 'POST', url: '/api/v1/p/fal/fal-ai/topaz/upscale/video', headers: { cookie: admin }, payload: { tool_model: 'topaz-proteus', video_url: videoUrl, target: '4k', _dz: { meta: { upscale: { audio_file: 'x.m4a' } } } } });
  assert.notEqual(JSON.parse(app.ctx.db.prepare('SELECT meta_json FROM generations WHERE id = ?').get(res.json().id).meta_json).upscale.audio_file, 'x.m4a');
  assert.equal(row.est_cost_usd, 0.296);
  // Unknown endpoints and modes are refused.
  res = await app.inject({ method: 'POST', url: '/api/v1/p/fal/fal-ai/topaz/upscale/video?m=x', headers: { cookie: admin }, payload: { video_url: videoUrl } });
  assert.equal(res.statusCode, 404);
});

test('a filtered video is upscaled from its clean original, and the upscale takes over the camera and texture (atlas 11)', async () => {
  const dir = path.join(dataDir, 'media-test');
  fs.mkdirSync(dir, { recursive: true });
  const cleanFile = path.join(dir, 'gen_tex_clean.mp4');
  const texFile = path.join(dir, 'gen_tex_clean-t2.mp4');
  mkVideo(cleanFile, { w: 854, h: 480 });
  fs.copyFileSync(cleanFile, texFile);
  const uid = app.ctx.db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const outputs = [{ path: texFile, clean: cleanFile, mime: 'video/mp4', ext: 'mp4', bytes: 1, tex: { preset: '8mm', on: true, strength: 45, v: 2 } }];
  const look = { on: true, camera: 'super-8', lens: 'clean' };
  app.ctx.db.prepare("INSERT INTO generations (id, user_id, endpoint, provider, provider_model, kind, status, cost_usd, outputs_json, meta_json, created_at, updated_at) VALUES ('gen_tex', ?, 'x', 'apimart', 'seedance-2.5', 'video', 'completed', 0.1, ?, ?, ?, ?)")
    .run(uid, JSON.stringify(outputs), JSON.stringify({ look, texture: { strength: 60 } }), Date.now(), Date.now());
  const before = calls.upload.length;
  const res = await app.inject({ method: 'POST', url: '/api/v1/p/fal/fal-ai/seedvr/upscale/video', headers: { cookie: admin }, payload: { tool_model: 'seedvr2', video_url: '/media/g/gen_tex/0-t2.mp4', target: '4k' } });
  assert.equal(res.statusCode, 200, res.body);
  const sentFiles = calls.upload.slice(before).map(([, name]) => name);
  assert.deepEqual(sentFiles, ['gen_tex_clean.mp4'], 'the clean original goes to the upscaler, never the grain');
  const meta = JSON.parse(app.ctx.db.prepare('SELECT meta_json FROM generations WHERE id = ?').get(res.json().id).meta_json);
  assert.deepEqual(meta.look, look, 'the camera carries over: the texture is made again at 4K');
  assert.deepEqual(meta.texture, { on: true, strength: 45 }, 'with the strength the user had set');
  assert.equal(meta.upscale.clean, true);
  assert.equal(meta.upscale.source, '/media/g/gen_tex/0-t2.mp4', 'the before/after view still shows what the user picked');
  // An upload (no texture) goes as it is and takes no camera.
  const res2 = await app.inject({ method: 'POST', url: '/api/v1/p/fal/fal-ai/seedvr/upscale/video', headers: { cookie: admin }, payload: { tool_model: 'seedvr2', video_url: videoUrl, target: '4k', _dz: { meta: { look: { on: true, camera: 'super-8' } }, texture: { on: true, strength: 90 } } } });
  const meta2 = JSON.parse(app.ctx.db.prepare('SELECT meta_json FROM generations WHERE id = ?').get(res2.json().id).meta_json);
  assert.equal(meta2.look, undefined, 'a look sent by the client is dropped (Codex x86)');
  assert.equal(meta2.texture, undefined);
  assert.equal(meta2.upscale.clean, undefined);
});

test('a digital camera with its noise off still gets the lens pass; the noise switch stays off', async () => {
  const dir = path.join(dataDir, 'media-test');
  fs.mkdirSync(dir, { recursive: true });
  const cleanFile = path.join(dir, 'gen_lens_clean.mp4');
  mkVideo(cleanFile, { w: 640, h: 360, secs: 1, audio: false });
  const uid = app.ctx.db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const outputs = [{ path: cleanFile, clean: cleanFile, mime: 'video/mp4', ext: 'mp4', bytes: 1 }];
  app.ctx.db.prepare("INSERT INTO generations (id, user_id, endpoint, provider, provider_model, kind, status, cost_usd, outputs_json, meta_json, created_at, updated_at) VALUES ('gen_lens', ?, 'x', 'apimart', 'seedance-2.5', 'video', 'completed', 0.1, ?, ?, ?, ?)")
    .run(uid, JSON.stringify(outputs), JSON.stringify({ look: { on: true, camera: 'modern', lens: 'vintage-prime', aperture: 'f/1.4' } }), Date.now(), Date.now());
  const res = await app.inject({ method: 'POST', url: '/dz/api/generations/gen_lens/texture', headers: { cookie: admin }, payload: { on: false } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().texture.on, false, 'noise stays off');
  const out = JSON.parse(app.ctx.db.prepare("SELECT outputs_json FROM generations WHERE id = 'gen_lens'").get().outputs_json)[0];
  assert.notEqual(out.path, out.clean, 'the lens pass made a filtered copy');
  assert.equal(out.tex.mods.n, 1.4);
});
