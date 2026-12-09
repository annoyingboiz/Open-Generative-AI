import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { apimart } from '../src/providers/apimart.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
let files;
let app;
let dataDir;
let adminCookie;
let userCookie;
const calls = { submit: [], upload: [], quote: [] };
const original = { submit: apimart.submit, poll: apimart.poll, upload: apimart.upload, quote: apimart.quote, actualCost: apimart.actualCost };
let nextQuote = null;

const cookieOf = (res) => {
  const raw = res.headers['set-cookie'];
  return (Array.isArray(raw) ? raw[0] : raw).split(';')[0];
};

function multipart(field, filename, mime, data) {
  const boundary = '----dz' + Date.now();
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

before(async () => {
  files = http.createServer((req, res) => { res.setHeader('content-type', 'image/png'); res.end(PNG); });
  await new Promise((r) => files.listen(0, '127.0.0.1', r));
  const fileUrl = `http://127.0.0.1:${files.address().port}/out.png`;

  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-gen-'));
  fs.mkdirSync(path.join(dataDir, 'catalog'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'catalog', 'apimart-models.json'), JSON.stringify({
    fetchedAt: Date.now(), list: [{ id: 'test-image', category: 'image', capability_tags: ['Text to Image'] }, { id: 'chat-model', category: 'chat' }],
  }));

  let polls = 0;
  apimart.submit = async (cfg, req) => { calls.submit.push({ cfg, req }); return { taskId: 'task_1' }; };
  apimart.poll = async () => (++polls < 2 ? { state: 'processing' } : { state: 'completed', outputs: [fileUrl], costUsd: 0.02 });
  apimart.quote = async (cfg, req) => { calls.quote.push(req); return nextQuote; };
  apimart.actualCost = async () => 0.031;
  apimart.upload = async (cfg, f) => { calls.upload.push(f); return { url: 'https://cdn.apimart.example/ref.png', expiresAt: Date.now() + 86_400_000 }; };

  app = await buildApp({
    host: '127.0.0.1', port: 0, studioUrl: 'http://127.0.0.1:9', dataDir, appSecret: 'test', sessionDays: 30, logLevel: 'error',
    startWorkers: false, testAllowLocalDownloads: true,
    providerEnv: { apimart: { apiKey: 'sk-test', proxy: '' }, atlas: { apiKey: '', proxy: '' } },
  }, { logger: false });
  await app.ready();

  const setupCode = fs.readFileSync(path.join(dataDir, 'setup-code'), 'utf8').trim();
  let res = await app.inject({ method: 'POST', url: '/setup', payload: { username: 'admin', displayName: 'Admin', password: 'admin-pass-1', setupCode } });
  adminCookie = cookieOf(res);
  await app.inject({ method: 'POST', url: '/dz/api/settings/people', headers: { cookie: adminCookie }, payload: { username: 'kid', name: 'Kid', password: 'kid-pass-12', limit: '0.01' } });
  res = await app.inject({ method: 'POST', url: '/login', payload: { username: 'kid', password: 'kid-pass-12' } });
  userCookie = cookieOf(res);
});

after(async () => {
  Object.assign(apimart, original);
  await app.close();
  files.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let uploadUrl;
let genId;

test('upload a reference image; non-media is refused', async () => {
  const mp = multipart('file', 'ref.png', 'image/png', PNG);
  let res = await app.inject({ method: 'POST', url: '/api/v1/upload_file', headers: { cookie: adminCookie, ...mp.headers }, payload: mp.payload });
  assert.equal(res.statusCode, 200, res.body);
  uploadUrl = res.json().url;
  assert.match(uploadUrl, /^\/media\/u\/up_[\w-]+\.png$/);
  const bad = multipart('file', 'x.html', 'text/html', Buffer.from('<script>'));
  res = await app.inject({ method: 'POST', url: '/api/v1/upload_file', headers: { cookie: adminCookie, ...bad.headers }, payload: bad.payload });
  assert.equal(res.statusCode, 400);
});

test('submit replaces our media links with provider uploads', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image', headers: { cookie: adminCookie },
    payload: { prompt: 'a cat', image_urls: [`https://director.example${uploadUrl}`], size: '1:1' } });
  assert.equal(res.statusCode, 200, res.body);
  genId = res.json().request_id;
  assert.match(genId, /^gen_/);
  const sent = calls.submit.at(-1);
  assert.equal(sent.cfg.apiKey, 'sk-test');
  assert.deepEqual(sent.req, { kind: 'image', model: 'test-image', body: { prompt: 'a cat', image_urls: ['https://cdn.apimart.example/ref.png'], size: '1:1' } });
  assert.equal(calls.upload.length, 1);
});

test('unknown model and non-media model are refused', async () => {
  let res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/nope', headers: { cookie: adminCookie }, payload: { prompt: 'x' } });
  assert.equal(res.statusCode, 404);
  res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/chat-model', headers: { cookie: adminCookie }, payload: { prompt: 'x' } });
  assert.equal(res.statusCode, 404);
  res = await app.inject({ method: 'POST', url: '/api/v1/nano-banana-pro', headers: { cookie: adminCookie }, payload: { prompt: 'x' } });
  assert.equal(res.statusCode, 404);
});

test('server polls, downloads the result, and serves it to the owner only', async () => {
  let res = await app.inject({ url: `/api/v1/predictions/${genId}/result`, headers: { cookie: adminCookie } });
  assert.equal(res.json().status, 'processing');
  // Make the job due and run the worker twice (processing → completed).
  app.ctx.db.prepare('UPDATE generations SET next_poll_at = 0').run();
  await app.ctx.generations.tick();
  app.ctx.db.prepare('UPDATE generations SET next_poll_at = 0').run();
  await app.ctx.generations.tick();
  res = await app.inject({ url: `/api/v1/predictions/${genId}/result`, headers: { cookie: adminCookie } });
  const body = res.json();
  assert.equal(body.status, 'completed', JSON.stringify(body));
  assert.equal(body.cost, 0.02);
  app.ctx.db.prepare('UPDATE generations SET settle_next_at = 0 WHERE settle_next_at IS NOT NULL').run();
  await app.ctx.generations.tick();
  res = await app.inject({ url: `/api/v1/predictions/${genId}/result`, headers: { cookie: adminCookie } });
  assert.equal(res.json().cost, 0.031, 'actual charge from the provider replaces the task cost');
  assert.equal(res.json().cost_final, true);
  assert.equal(app.ctx.db.prepare('SELECT cost_source FROM generations WHERE id = ?').get(genId).cost_source, 'provider');
  assert.match(body.outputs[0], new RegExp(`^/media/g/${genId}/0\\.png$`));
  res = await app.inject({ url: body.outputs[0], headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.deepEqual(res.rawPayload, PNG);
  res = await app.inject({ url: body.outputs[0], headers: { cookie: adminCookie, range: 'bytes=0-3' } });
  assert.equal(res.statusCode, 206);
  assert.equal(res.rawPayload.length, 4);
  // Package 10: one set of bytes per URL, kept by the browser; If-Range guards a mixed range.
  assert.equal(res.headers['cache-control'], 'private, max-age=31536000, immutable');
  assert.ok(res.headers.etag);
  let r2 = await app.inject({ url: body.outputs[0], headers: { cookie: adminCookie, range: 'bytes=0-3', 'if-range': res.headers.etag } });
  assert.equal(r2.statusCode, 206);
  r2 = await app.inject({ url: body.outputs[0], headers: { cookie: adminCookie, range: 'bytes=0-3', 'if-range': '"other"' } });
  assert.equal(r2.statusCode, 200, 'a range for other bytes gets the whole file');
  r2 = await app.inject({ url: `${body.outputs[0]}?info=1`, headers: { cookie: adminCookie } });
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.json().bytes, PNG.length);
  r2 = await app.inject({ url: `${body.outputs[0]}?info=1`, headers: { cookie: userCookie } });
  assert.equal(r2.statusCode, 404, 'the size is private too');
  res = await app.inject({ url: body.outputs[0], headers: { cookie: userCookie } });
  assert.equal(res.statusCode, 404, 'other users cannot open it');
  res = await app.inject({ url: `/api/v1/predictions/${genId}/result`, headers: { cookie: userCookie } });
  assert.equal(res.statusCode, 404);
});

test('a video URL keeps one set of bytes: ?play=1 only points (package 10)', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const tmp = path.join(dataDir, 'clip.mp4');
  try { execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', tmp]); }
  catch { t.skip('no ffmpeg'); return; }
  const mp = multipart('file', 'clip.mp4', 'video/mp4', fs.readFileSync(tmp));
  let res = await app.inject({ method: 'POST', url: '/api/v1/upload_file', headers: { cookie: adminCookie, ...mp.headers }, payload: mp.payload });
  assert.equal(res.statusCode, 200, res.body);
  const url = res.json().url;
  res = await app.inject({ url: `${url}?play=1`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, url, 'a light video plays as itself');
  assert.match(res.headers['cache-control'], /max-age=30\b/);
  res = await app.inject({ url: `${url}?play=0123456789abcdef`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, url, 'an unknown copy falls back to the original');
  res = await app.inject({ url: `${url}?play=1`, headers: { cookie: userCookie } });
  assert.equal(res.statusCode, 404);
  res = await app.inject({ url, headers: { cookie: adminCookie, range: 'bytes=0-15' } });
  assert.equal(res.statusCode, 206);
  assert.equal(res.rawPayload.subarray(4, 8).toString(), 'ftyp');
});

test('history is per user; trash hides an item', async () => {
  let res = await app.inject({ url: '/api/v1/history', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 1);
  assert.equal(res.json().items[0].provider, 'apimart');
  res = await app.inject({ url: '/api/v1/history', headers: { cookie: userCookie } });
  assert.equal(res.json().items.length, 0);
  res = await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${genId}/media`, headers: { cookie: userCookie } });
  assert.equal(res.statusCode, 404, 'cannot delete someone else\'s');
  res = await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${genId}/media`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 200);
  res = await app.inject({ url: '/api/v1/history', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 0);
  // The trash lists it; restore brings it back.
  res = await app.inject({ url: '/api/v1/history?trash=1', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 1);
  assert.ok(res.json().items[0].deleted_at);
  res = await app.inject({ method: 'POST', url: `/api/v1/predictions/${genId}/restore`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 200);
  res = await app.inject({ url: '/api/v1/history', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 1);
});

test('library: studio and its settings are stored, not sent; likes; delete for good only from the trash', async () => {
  let res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image', headers: { cookie: adminCookie },
    payload: { prompt: 'a dog', size: '1:1', _dz: { studio: 'cinema', meta: { camera: 'Alexa 35', lens: '50mm' } } } });
  assert.equal(res.statusCode, 200, res.body);
  const id = res.json().request_id;
  assert.deepEqual(calls.submit.at(-1).req.body, { prompt: 'a dog', size: '1:1' }, '_dz never reaches the provider');
  res = await app.inject({ url: '/api/v1/history?studio=cinema', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 1);
  assert.deepEqual(res.json().items[0].meta, { camera: 'Alexa 35', lens: '50mm' });
  assert.equal(res.json().items[0].studio, 'cinema');
  res = await app.inject({ url: '/api/v1/history?studio=image', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 0);
  res = await app.inject({ url: '/api/v1/history?studio=other', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 1, 'items without a studio');
  res = await app.inject({ url: '/api/v1/history?status=processing', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 1);

  res = await app.inject({ method: 'POST', url: `/api/v1/predictions/${id}/like`, headers: { cookie: userCookie }, payload: { liked: true } });
  assert.equal(res.statusCode, 404, 'only the owner');
  res = await app.inject({ method: 'POST', url: `/api/v1/predictions/${id}/like`, headers: { cookie: adminCookie }, payload: { liked: true } });
  assert.equal(res.json().liked, true);
  res = await app.inject({ url: '/api/v1/history?liked=1', headers: { cookie: adminCookie } });
  assert.deepEqual(res.json().items.map((i) => i.id), [id]);
  await app.inject({ method: 'POST', url: `/api/v1/predictions/${id}/like`, headers: { cookie: adminCookie }, payload: { liked: false } });
  res = await app.inject({ url: '/api/v1/history?liked=1', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 0);

  res = await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${id}`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 409, 'trash first');
  await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${id}/media`, headers: { cookie: adminCookie } });
  res = await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${id}`, headers: { cookie: userCookie } });
  assert.equal(res.statusCode, 404);
  res = await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${id}`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 409, 'not while it is still running');
  app.ctx.db.prepare("UPDATE generations SET status = 'completed', cost_usd = 0.5 WHERE id = ?").run(id);
  res = await app.inject({ method: 'DELETE', url: `/api/v1/predictions/${id}`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 200, res.body);
  res = await app.inject({ url: '/api/v1/history?trash=1', headers: { cookie: adminCookie } });
  assert.equal(res.json().items.length, 0);
  // The row stays as a tombstone, so its cost still counts.
  const row = app.ctx.db.prepare('SELECT purged_at, cost_usd, outputs_json FROM generations WHERE id = ?').get(id);
  assert.ok(row.purged_at);
  assert.equal(row.cost_usd, 0.5);
  res = await app.inject({ method: 'POST', url: `/api/v1/predictions/${id}/restore`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 404, 'deleted for good cannot come back');
  res = await app.inject({ url: '/api/v1/history?limit=-1', headers: { cookie: adminCookie } });
  assert.ok(res.json().items.length <= 1, 'limit is clamped');
});

test('monthly limit stops generation', async () => {
  // Kid's limit is $0.01; a previous paid job brings them over.
  app.ctx.db.prepare("INSERT INTO generations (id, user_id, endpoint, provider, provider_model, kind, status, cost_usd, created_at, updated_at) VALUES ('gen_old', 2, 'x', 'apimart', 'test-image', 'image', 'completed', 0.02, ?, ?)").run(Date.now(), Date.now());
  let res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image', headers: { cookie: userCookie }, payload: { prompt: 'x' } });
  assert.equal(res.statusCode, 404, 'non-admins cannot bypass the catalog');
  res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image?m=t2i', headers: { cookie: userCookie }, payload: { prompt: 'x' } });
  assert.equal(res.statusCode, 402, 'unpriced model is not allowed with a limit');
  // With a price, the limit itself applies.
  const variant = app.ctx.catalog.variant('p/apimart/test-image?m=t2i');
  variant.server.price = { usd: 0.02, unit: 'image' };
  res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image?m=t2i', headers: { cookie: userCookie }, payload: { prompt: 'x' } });
  assert.equal(res.statusCode, 402);
  assert.match(res.json().detail, /limit is used up|Not enough left this month/);
});

test('quote: provider price for our account, media replaced by placeholders, limit uses it', async () => {
  nextQuote = { usd: 0.05, exact: true };
  let res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: userCookie },
    payload: { endpoint: 'p/apimart/test-image?m=t2i', body: { prompt: 'x', image_urls: ['/media/u/up_abc.png'] } } });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json().price, { usd: 0.05, exact: true, source: 'quote' });
  assert.equal(res.json().budget.limit, 0.01, 'a limited user sees what is left of the month');
  assert.equal(res.json().budget.left, 0);
  assert.equal(calls.quote.at(-1).model, 'test-image');
  res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: userCookie }, payload: { endpoint: 'p/apimart/test-image', body: {} } });
  assert.equal(res.statusCode, 404, 'outside the catalog only for admins');
  res = await app.inject({ method: 'POST', url: '/dz/api/quote', headers: { cookie: userCookie }, payload: { endpoint: 'https://evil/x', body: {} } });
  assert.equal(res.statusCode, 400);
  // The kid is over the $0.01 limit; the quoted price is what the check uses.
  res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image?m=t2i', headers: { cookie: userCookie }, payload: { prompt: 'y' } });
  assert.equal(res.statusCode, 402);
  assert.match(res.json().detail, /limit is used up|Not enough left this month/);
  nextQuote = null;
});

test('retry: a failed job goes again as sent, in the same place; only the author, only when failed', async () => {
  let res = await app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image?m=t2i', headers: { cookie: adminCookie },
    payload: { prompt: 'a dog', size: '1:1', _dz: { studio: 'image', meta: { entryKey: 'x', prompt: 'a dog' } } } });
  assert.equal(res.statusCode, 200, res.body);
  const id = res.json().request_id;
  res = await app.inject({ method: 'POST', url: `/dz/api/generations/${id}/retry`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 409, 'not failed yet');
  app.ctx.db.prepare("UPDATE generations SET status = 'failed', error = 'content filter' WHERE id = ?").run(id);
  res = await app.inject({ method: 'POST', url: `/dz/api/generations/${id}/retry`, headers: { cookie: userCookie } });
  assert.ok([403, 404].includes(res.statusCode), 'someone else\'s');
  const before = calls.submit.length;
  res = await app.inject({ method: 'POST', url: `/dz/api/generations/${id}/retry`, headers: { cookie: adminCookie } });
  assert.equal(res.statusCode, 200, res.body);
  const again = res.json().request_id;
  assert.notEqual(again, id);
  assert.equal(calls.submit.length, before + 1);
  assert.deepEqual(calls.submit.at(-1).req.body, { prompt: 'a dog', size: '1:1' });
  const row = app.ctx.db.prepare('SELECT studio, meta_json, prompt FROM generations WHERE id = ?').get(again);
  assert.equal(row.studio, 'image');
  assert.equal(row.prompt, 'a dog');
  assert.equal(JSON.parse(row.meta_json).retryOf, id);
  res = await app.inject({ url: '/api/v1/history?studio=image', headers: { cookie: adminCookie } });
  assert.ok(res.json().items.some((i) => i.id === again && 'completed_at' in i));
});

test('frame: only a finished video has frames', async () => {
  const res = await app.inject({ method: 'POST', url: `/dz/api/generations/${genId}/frame`, headers: { cookie: adminCookie }, payload: { at: 'last' } });
  assert.equal(res.statusCode, 409, 'a picture has no frames');
});

test('Phone job files (transient uploads): hidden from the list, removed by the server only, never inferred from a name', async () => {
  const gens = app.ctx.generations;
  // A user's own file whose name looks like a job file stays a normal upload.
  const mp = multipart('file', 'dz-transient:holiday.png', 'image/png', PNG);
  let res = await app.inject({ method: 'POST', url: '/api/v1/upload_file', headers: { cookie: adminCookie, ...mp.headers }, payload: mp.payload });
  assert.equal(res.statusCode, 200, res.body);
  const own = res.json().url;
  const admin = app.ctx.db.prepare("SELECT * FROM users WHERE username = 'admin'").get();
  const job = await gens.saveTransient(admin, { buffer: PNG, mime: 'image/png', name: 'phone-canvas.png' });
  res = await app.inject({ method: 'GET', url: '/api/v1/uploads?limit=100', headers: { cookie: adminCookie } });
  const listed = res.json().items.map((i) => i.url);
  assert.ok(listed.includes(own), 'the user file is listed');
  assert.ok(!listed.includes(job.url), 'the job file is not');
  // The user cannot delete a job file (the server does, when the job ends).
  res = await app.inject({ method: 'POST', url: '/api/v1/uploads/delete', headers: { cookie: adminCookie }, payload: { ids: [job.id] } });
  assert.deepEqual(res.json().done, []);
  // The sweep and a job's own clean-up touch only job files.
  assert.equal(gens.dropTransient([own, job.url]), 1);
  assert.ok(gens.mediaFileForUrl(admin, own), 'the user file is still there');
  assert.equal(gens.mediaFileForUrl(admin, job.url), null);
  assert.equal(gens.dropTransient(null, Date.now() + 1000), 0);
});

test('Astra trace: a directed clip needs its owner\'s resolved trace; the link is written before the provider is called; the page renders no script from the address', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(dataDir, 'app.db'));
  const admin = db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const put = (id, status, reviewed) => db.prepare('INSERT INTO astra_traces (id, user_id, status, created_at, updated_at, reviewed_sha256, json) VALUES (?, ?, ?, 1, 1, NULL, ?)').run(id, admin, status, JSON.stringify({ schema: 'astra-trace/1', runId: id, status, passes: [], prompt: { reviewed } }));
  put('tr-ok', 'resolved', 'A woman sits. The lamp glows.');
  put('tr-failed', 'failed', '');
  const send = (meta) => app.inject({ method: 'POST', url: '/api/v1/p/apimart/test-image', headers: { cookie: adminCookie },
    payload: { prompt: 'A woman sits. The lamp glows.', size: '1:1', _dz: { studio: 'cinema', directed: true, meta: { directed: { optics: { shot_map: 'resolved' }, ...meta } } } } });
  const before = calls.submit.length;
  for (const meta of [{}, { traceId: 'tr-missing' }, { traceId: 'tr-failed' }, { traceId: '</script><script>x()</script>' }]) {
    const res = await send(meta);
    assert.equal(res.statusCode, 409, JSON.stringify(meta));
  }
  assert.equal(calls.submit.length, before, 'nothing was sent without a resolved trace');
  let linkedBeforeSend = null;
  const submit = apimart.submit;
  apimart.submit = async (cfg, req) => { linkedBeforeSend = db.prepare('SELECT COUNT(*) AS n FROM astra_trace_links WHERE trace_id = ?').get('tr-ok').n; return submit(cfg, req); };
  const res = await send({ traceId: 'tr-ok' });
  apimart.submit = submit;
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(linkedBeforeSend, 1, 'the link exists before the provider is called');
  const t = (await app.inject({ url: `/dz/api/generations/${res.json().id}/trace`, headers: { cookie: adminCookie } })).json();
  assert.equal(t.links[0].edits.edited, false);
  assert.equal((await app.inject({ url: '/dz/astra/trace/%3C%2Fscript%3E', headers: { cookie: adminCookie } })).statusCode, 404);
  const page = await app.inject({ url: '/dz/astra/trace/tr-ok', headers: { cookie: adminCookie } });
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  db.close();
});
