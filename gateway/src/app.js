// The gateway application: sits in front of the Next.js studio.
//   /login /setup /logout /dz/*   — handled here (accounts, settings, JSON for the shell)
//   /api/*                         — handled here (provider gateway; legacy upstream routes are blocked)
//   everything else               — proxied to the studio, only for signed-in users
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import httpProxy from '@fastify/http-proxy';
import multipart from '@fastify/multipart';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import net from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
import { openDatabase } from './db.js';
import { loadMasterKey, newToken } from './crypto.js';
import { createAuth, createLoginThrottle, publicUser, SESSION_COOKIE, UserError } from './auth.js';
import { PROVIDERS, providerById, createProviderSettings, fetchBalances, balanceOf, isMaskedProxy } from './providers/index.js';
import { local, configureLocal, localConfigured } from './providers/local.js';
import { apimart, configureApimartFiles } from './providers/apimart.js';
import { elevenlabs, configureElevenlabsFiles, toSrt } from './providers/elevenlabs.js';
import { ProviderHttpError } from './providers/http.js';
import { validateProxyUrl } from './providers/http.js';
import { loginPage, setupPage } from './pages.js';
import { newId, createStorage, sendFile, isAllowedUploadMime } from './storage.js';
import { createCatalog, DEFAULT_RECOMMENDED, ADMIN_ONLY } from './catalog/index.js';
import { createChanges } from './catalog/changes.js';
import { createGenerations, GenerationError } from './generations.js';
import { createProjects, ProjectError } from './projects.js';
import { createElements, ElementError } from './elements.js';
import { createLlm, LlmError } from './llm.js';
import { createChatGpt } from './chatgpt.js';
import { kbHasVectors } from './seedance-kb/index.js';
import { createPromptAdapter, AdaptError } from './prompt-adapter.js';
import { createSurveyCache } from './survey-cache.js';
import { cleanLook, renderLook, lookHints, lookAdvice, cameraOf, textureOf, textureModsOf, reshootPrompt, isCanvasCamera, CANVAS_SCALE, framingConflict, placeTagOf, cleanRoles } from './look.js';
import { makeCanvas, uprightPng, centreSsim, compositeBack, DRIFT_SSIM } from './canvas.js';
import { applyTexture, lensProfile, TEXTURE_DEFAULT, TEXTURE_OFF_BY_DEFAULT } from './texture.js';
import { qualityCheck } from './qc.js';
import { measureColorShift, applyColorShift, sourceUrlOf, shiftWords, matchedExt, COLOR_ALGO, COLOR_MIN_SHIFT } from './color-match.js';
import { createStoryboards, StoryboardError } from './storyboards.js';
import { EditError, sweepTemp, frameOf } from './edit.js';
import { storyboardPage } from './storyboard-print.js';
import { createDirector, DirectorError } from './director.js';
import { createFilmSort, SortError } from './film-sort.js';
import { createAssistants, AssistantError } from './assistants.js';
import { pdfText, PdfError } from './pdftext.js';
import { createThumbs } from './thumbs.js';
import { createMedia } from './media.js';
import { createQuoter } from './quotes.js';
import { toProviderBody, BodyError } from './catalog/build.js';
import { falTool, falBody, falPrice } from './providers/fal-tools.js';
import { VIDEO_UPSCALE, isVideoUpscaleEndpoint, videoUpscaleBody, providerPayload, videoUpscalePrice, videoInfo, outputSize, restoreAudio, extractAudio, VideoUpscaleError } from './video-upscale.js';
import { imageSize } from './imagesize.js';
import sharp from 'sharp';
import { createTraceStore } from './astra-trace.js';
import { tracePage } from './astra-trace-page.js';

const PUBLIC_PATHS = new Set(['/login', '/setup', '/healthz', '/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/manifest.webmanifest', '/dz/fonts/inter-latin.woff2', '/dz/fonts/inter-cyrillic.woff2']);
// The product's icons (package 11): needed on the sign-in page too.
const BRAND_FILES = { 'favicon.svg': 'image/svg+xml', 'favicon.ico': 'image/x-icon', 'favicon-16.png': 'image/png', 'favicon-32.png': 'image/png', 'favicon-48.png': 'image/png', 'apple-touch-icon.png': 'image/png', 'icon-192.png': 'image/png', 'icon-512.png': 'image/png', 'director-mark.svg': 'image/svg+xml', 'app-icon.svg': 'image/svg+xml' };

export async function buildApp(config, { logger = true } = {}) {
  process.umask(0o077); // database, keys and files readable by this user only
  const db = openDatabase(config.dataDir);
  const masterKey = loadMasterKey(config.dataDir, config.appSecret);
  const auth = createAuth({ db, sessionDays: config.sessionDays });
  const providers = createProviderSettings({ db, masterKey, envDefaults: config.providerEnv });
  const throttle = createLoginThrottle();

  const app = Fastify({
    logger: logger ? { level: config.logLevel } : false,
    trustProxy: config.trustProxy,
    bodyLimit: 2 * 1024 * 1024, // uploads have their own limits (multipart)
  });
  const storage = createStorage(config.dataDir, { allowLocalDownloads: config.testAllowLocalDownloads === true });
  // Small app-wide settings kept in the meta table (key "setting:<name>", JSON value).
  const appSettings = {
    get(name, fallback) {
      const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(`setting:${name}`);
      try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; }
    },
    set(name, value) {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(`setting:${name}`, JSON.stringify(value));
    },
  };
  const getRecommended = () => appSettings.get('recommended', DEFAULT_RECOMMENDED);
  const changes = createChanges({ dir: path.join(config.dataDir, 'catalog'), log: app.log, notify: (added) => notifyChanges(added) });
  async function notifyChanges(added) {
    const { botToken, chatId } = config.telegram || {};
    if (!botToken || !chatId || !added.length) return;
    const reverted = added.filter((e) => e.status === 'reverted').length;
    // Provider error texts may echo prompts or signed links: for refusals only the setting names go out.
    const safeDetail = (e) => (e.type === 'rejected' ? '' : String(e.detail || '').replace(/https?:\/\/\S+/g, '[link]').slice(0, 80));
    const lines = added.slice(0, 12).map((e) => `• ${e.provider} · ${e.name || e.model || e.endpoint || ''} — ${e.type}${e.param ? ` ${e.param}` : ''}${safeDetail(e) ? `: ${safeDetail(e)}` : ''}`);
    const text = [`Director: ${added.length} provider change(s)${reverted ? `, ${reverted} rolled back` : ''}`, ...lines, added.length > 12 ? `…and ${added.length - 12} more` : '', config.publicUrl ? `${config.publicUrl}/settings/changes` : ''].filter(Boolean).join('\n');
    try {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10_000) });
    } catch (error) { app.log.warn(`telegram: ${error.message}`); }
  }
  configureLocal(config.localBridgeDir);
  sweepTemp(); // edits cut short by a restart
  configureApimartFiles(path.join(config.dataDir, 'apimart-speech'));
  apimart.sweepFiles();
  setInterval(() => apimart.sweepFiles(), 3600_000).unref();
  configureElevenlabsFiles(path.join(config.dataDir, 'elevenlabs'));
  elevenlabs.sweepFiles();
  setInterval(() => elevenlabs.sweepFiles(), 3600_000).unref();
  const catalog = createCatalog({ dataDir: config.dataDir, providers, log: app.log, getRecommended, changes, localEnabled: localConfigured });
  const quoter = createQuoter({ providers, log: app.log });
  const projects = createProjects({ db });
  // Fast start, playback copies and frame strips for videos (package 10).
  const media = createMedia({ dataDir: config.dataDir, log: app.log });
  // A new picture gets its screen-size copies (2048 / 2880 px, for the large view) right away, in the
  // background, so opening it never waits for one (package 10).
  const prepareVideo = media.prepare;
  media.prepare = async (file) => {
    if (/\.(jpe?g|png|webp|gif|avif)$/i.test(file)) { const ext = file.split('.').pop().toLowerCase(); const mime = `image/${ext === 'jpg' ? 'jpeg' : ext}`; for (const w of [2048, 2880]) thumbs.thumbFor(file, mime, w).catch(() => {}); return false; }
    return prepareVideo(file);
  };
  const generations = createGenerations({ db, storage, providers, catalog, log: app.log, media, projects, maxActiveJobsPerUser: config.maxActiveJobsPerUser, uploadQuotaBytes: config.userUploadQuotaBytes ?? Infinity, maxUploadBytes: config.maxUploadBytes ?? Infinity, onProviderRejected: (r) => changes.providerRejected(r), ...(config.testSettleDelaysMs ? { settleDelaysMs: config.testSettleDelaysMs } : {}) });
  const elements = createElements({ db, projects, generations, log: app.log });
  const storyboards = createStoryboards({ db, projects, generations, log: app.log });
  generations.setOnCompleted(async (row) => {
    try { storyboards.attachGenerated(row); } catch (error) { app.log.warn(`storyboard ${row?.id}: ${error.message}`); }
    // A picture made from a source picture: its colour is measured against the chain's first picture
    // (free, in the background); a shift shows as a badge on the tile. Nothing is corrected here.
    if (row?.kind === 'image') colourCheckSoon();
    await elements.attachGenerated(row);
  });
  // Most video upscalers drop the sound: put the original's back in. The sound
  // was copied aside when the job started (job-owned, survives deleting the source).
  const audioDir = path.join(config.dataDir, 'upscale-audio');
  fs.mkdirSync(audioDir, { recursive: true });
  const audioFileOf = (row) => {
    let up = null;
    try { up = JSON.parse(row.meta_json || '{}').upscale; } catch { up = null; }
    const name = up?.audio_file;
    return name && /^[a-z0-9_-]+\.m4a$/i.test(name) ? path.join(audioDir, name) : null;
  };
  // Texture filter (handoff 17, §6): a video made with a film or video camera gets the
  // camera's texture right after it is saved; the clean original stays next to it. Modern and Phone
  // get digital noise only when it was turned on (5.12); the control is still there to add it later.
  const textureWanted = (row) => {
    if (row.kind !== 'video') return null;
    let meta = null;
    try { meta = JSON.parse(row.meta_json || '{}'); } catch { meta = null; }
    // Stored looks pass through cleanLook again: a client could write meta.look directly (Codex x87).
    const look = cleanLook(meta?.look);
    const mods = textureModsOf(look);
    // Camera on Auto with a lens or aperture: the digital pass, for its lens part.
    const preset = textureOf(look) || (lensProfile(mods || {}) ? 'noise' : null);
    if (!preset) return null;
    const t = meta?.texture || {};
    // Digital noise (Modern, Phone) only when asked for; film and video textures are on unless turned off.
    const on = TEXTURE_OFF_BY_DEFAULT.includes(preset) ? t.on === true : t.on !== false;
    const strength = Number.isFinite(Number(t.strength)) ? Math.max(0, Math.min(100, Math.round(Number(t.strength)))) : TEXTURE_DEFAULT;
    return withLensOnly({ preset, mods, on, strength });
  };
  // A digital camera with its noise off still gets the lens pass (falloff, veil, soft edges by f-number): the noise
  // switch is the noise's alone. Film and video textures turned off stay clean, lens included.
  // Strength 0 with noise on = no noise, the lens still (Codex x87).
  const withLensOnly = (want) => (TEXTURE_OFF_BY_DEFAULT.includes(want.preset) && !(want.on && want.strength > 0) && lensProfile(want.mods || {}) ? { ...want, lensOnly: true } : want);
  // Phone (§5.1): the canvas the model fills and an upright copy of the source for the check,
  // both job files (hidden from the library). Removed as soon as the response is sent unless
  // the job was sent (keep()); a sent job removes them once its result is checked.
  async function phoneTransients(req, reply, srcPath, projectId, folderId) {
    const urls = [];
    let kept = false;
    // Only once our answer was really sent (an error before the job was stored). If the browser
    // went away mid-request the job may still be stored after this: the hourly sweep decides.
    reply.raw.once('close', () => { if (!kept && urls.length && reply.raw.writableFinished) { try { generations.dropTransient(urls); } catch (error) { app.log.warn(`transient files: ${error.message}`); } } });
    const copy = await generations.saveTransient(req.user, { buffer: await uprightPng(srcPath), mime: 'image/png', name: 'phone-source.png', projectId, folderId });
    urls.push(copy.url);
    const canvas = await generations.saveTransient(req.user, { buffer: await makeCanvas(srcPath), mime: 'image/png', name: 'phone-canvas.png', projectId, folderId });
    urls.push(canvas.url);
    return { sourceCopy: copy.url, canvas: canvas.url, keep: () => { kept = true; } };
  }
  const canvasOf = (row) => {
    if (row.kind !== 'image') return null;
    try { return JSON.parse(row.meta_json || '{}').canvas || null; } catch { return null; }
  };
  async function texturize(out, want, v) {
    const clean = out.clean || out.path;
    let file = clean;
    if ((want.on && want.strength > 0) || want.lensOnly) {
      const info = await videoInfo(clean);
      const dst = clean.replace(/(\.[a-z0-9]+)$/i, `-t${v}$1`);
      // Into a temporary file first: a failed render leaves nothing behind.
      const tmp = clean.replace(/(\.[a-z0-9]+)$/i, `-t${v}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp$1`);
      try {
        const noiseOff = !(want.on && want.strength > 0);
        await applyTexture(clean, tmp, want.preset, noiseOff ? TEXTURE_DEFAULT : want.strength, { width: info?.width, height: info?.height, fps: info?.fps }, { mods: noiseOff ? { ...(want.mods || {}), noiseOff: true } : (want.mods || null) });
        fs.renameSync(tmp, dst);
      } finally { fs.rmSync(tmp, { force: true }); }
      file = dst;
    }
    const old = out.path !== clean ? out.path : null;
    Object.assign(out, { path: file, clean, bytes: fs.statSync(file).size, tex: { preset: want.preset, ...(want.mods ? { mods: want.mods } : {}), on: want.on && want.strength > 0, strength: want.strength, v } });
    return old;
  }
  generations.setAfterDownload({
    wants: (row) => (row.studio === 'upscale' && row.kind === 'video' && Boolean(audioFileOf(row))) || Boolean(textureWanted(row)) || Boolean(canvasOf(row)),
    run: async (row, saved) => {
      // Phone canvas extension (§5.1): the middle must still be the source; if it drifted, put the source back.
      const cv = canvasOf(row);
      if (cv) {
        const owner = { id: row.user_id, role: 'user' };
        const src = generations.mediaFileForUrl(owner, cv.sourceCopy || cv.source) || generations.mediaFileForUrl(owner, cv.source);
        for (const out of saved) {
          if (!src?.path || !/^image\//.test(out.mime || '')) continue;
          try {
            const score = await centreSsim(src.path, out.path);
            const composited = score < DRIFT_SSIM;
            if (composited) { await compositeBack(src.path, out.path); out.bytes = fs.statSync(out.path).size; }
            out.canvasCheck = { ssim: Math.round(score * 1000) / 1000, composited };
            app.log.info({ gen: row.id, ssim: out.canvasCheck.ssim, composited }, 'phone canvas centre check');
          } catch (error) { app.log.warn(`canvas check ${row.id}: ${error.message}`); }
        }
        generations.dropTransient([cv.canvas, cv.sourceCopy].filter(Boolean), 0, row.id);
      }
      // The sound back into an upscale first, so the clean original keeps it for every re-render.
      const audio = audioFileOf(row);
      if (audio && fs.existsSync(audio)) {
        for (const out of saved) {
          if (!/^video\//.test(out.mime || '')) continue;
          const info = await videoInfo(out.path);
          if (!info || info.audio) continue;
          const ok = (await restoreAudio(out.path, audio)) || (await restoreAudio(out.path, audio));
          if (ok) out.bytes = fs.statSync(out.path).size;
          else app.log.warn(`upscale ${row.id}: could not put the sound back`);
        }
      }
      const want = textureWanted(row);
      if (want) {
        for (const out of saved) {
          if (!/^video\//.test(out.mime || '')) continue;
          try { await texturize(out, want, 1); } catch (error) { app.log.warn(`texture ${row.id}: ${error.message}`); }
        }
      }
      if (!audio) return;
      fs.rmSync(audio, { force: true });
    },
  });
  const pruneAudio = () => {
    for (const f of fs.readdirSync(audioDir)) {
      const p = path.join(audioDir, f);
      try { if (Date.now() - fs.statSync(p).mtimeMs > 3 * 86_400_000) fs.rmSync(p, { force: true }); } catch { /* gone */ }
    }
  };
  const chatgpt = createChatGpt({ db, masterKey, config, log: app.log });
  const llm = createLlm({ db, providers, generations, config, log: app.log, chatgpt });
  const familyNames = () => new Map(catalog.families().map((f) => [f.key, f.name]));
  const astraTraces = createTraceStore(db);
  const adapter = createPromptAdapter({ llm, log: app.log, familyName: (key) => familyNames().get(key) || null,
    surveyCache: createSurveyCache({ dir: path.join(config.dataDir, 'crew-surveys') }), crewModels: config.crewModels || {},
    crewSurveys: config.crewSurveys === true, crewEffort: config.crewEffort || {}, traces: astraTraces, astraKb: process.env.ASTRA_KB !== '0', kbVectors: process.env.KB_VECTORS !== '0' && kbHasVectors() });
  // Adapting costs a text-model call: at most 2 at once and 20 a minute per person.
  const adaptLoad = new Map(); // userId -> { running, times[] }
  const adaptJobs = new Map(); // job id -> { user, at, status, result, error } (async Adapt, 15 minutes)
  const director = createDirector({ llm, adapter, familyName: (key) => familyNames().get(key) || null });
  const filmSort = createFilmSort({ llm });
  const assistants = createAssistants({ db, projects, generations, llm, adapter, log: app.log });
  // Planning a scene: one text-model call at a time and 6 a minute per person.
  const planLoad = new Map(); // userId -> { running, times[] }
  const thumbs = createThumbs({ dataDir: config.dataDir, log: app.log });
  if (config.startWorkers !== false) setInterval(() => { try { thumbs.prune(); pruneAudio(); } catch { /* ignore */ } }, 24 * 3600_000).unref?.();
  if (config.startWorkers !== false) {
    setTimeout(() => elements.attachPending().catch(() => {}), 30_000).unref?.();
    setInterval(() => elements.attachPending().catch(() => {}), 10 * 60_000).unref?.();
    setTimeout(() => { try { storyboards.attachPending(); } catch { /* logged inside */ } }, 30_000).unref?.();
    setInterval(() => { try { storyboards.attachPending(); } catch { /* logged inside */ } }, 10 * 60_000).unref?.();
    // Phone canvas files of jobs that failed or were never sent (a finished job removes its own).
    const dropOld = () => { try { generations.dropTransient(null, Date.now() - 6 * 3600_000); } catch (error) { app.log.warn(`transient files: ${error.message}`); } };
    setTimeout(dropOld, 60_000).unref?.();
    setInterval(dropOld, 3600_000).unref?.();
  }
  app.decorate('ctx', { db, auth, providers, config, catalog, generations, elements, storyboards, director, assistants, llm, chatgpt, adapter });
  await app.register(cookie);
  await app.register(formbody);
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 } });

  const isHttps = (req) => req.protocol === 'https';
  // Real client IP: Cloudflare's header when the request came through our
  // trusted local tunnel, otherwise the address Fastify resolved.
  const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
  const clientIp = (req) => {
    const cf = String(req.headers['cf-connecting-ip'] || '').trim();
    return (LOOPBACK.has(req.socket.remoteAddress) && net.isIP(cf) && cf) || req.ip;
  };
  const setSessionCookie = (req, reply, token) => reply.setCookie(SESSION_COOKIE, token, {
    path: '/', httpOnly: true, sameSite: 'lax', secure: isHttps(req), maxAge: config.sessionDays * 86_400,
  });
  const html = (reply, body, code = 200) => reply.code(code).type('text/html; charset=utf-8').header('cache-control', 'no-store').send(body);
  const safeNext = (value) => (typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/library/studio');

  // ── Auth gate ───────────────────────────────────────────────────────────
  const crossSite = (req) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
    if (req.headers['sec-fetch-site'] === 'cross-site') return true;
    const origin = req.headers.origin;
    if (!origin || origin === 'null') return Boolean(origin);
    try { return new URL(origin).host !== req.headers.host; } catch { return true; }
  };

  app.addHook('onRequest', async (req, reply) => {
    const urlPath = req.url.split('?')[0];
    // CSRF guard for every state-changing request, sign-in and setup included.
    if (crossSite(req)) return reply.code(403).send({ error: 'Cross-origin request blocked' });
    req.user = auth.userFromToken(req.cookies?.[SESSION_COOKIE]);
    if (PUBLIC_PATHS.has(urlPath) || (urlPath.startsWith('/dz/brand/') && Object.hasOwn(BRAND_FILES, urlPath.slice(10)))) return;
    if (!auth.hasUsers()) return reply.redirect('/setup');
    // Settings: the "This server" sections are for admins only; others land on their account.
    if (req.user && req.user.role !== 'admin' && req.method === 'GET' && /^\/settings\/(providers|models|changes|text-models|people|sources|test|accounts|recommended)(\/|$)/.test(urlPath)) return reply.redirect('/settings/account');
    if (req.user) return;
    if (urlPath.startsWith('/api/') || urlPath.startsWith('/dz/api/') || req.method !== 'GET') {
      return reply.code(401).send({ error: 'Sign in required' });
    }
    return reply.redirect(`/login?next=${encodeURIComponent(req.url)}`);
  });

  // Security headers on everything we send, including the studio pages.
  // The CSP keeps the browser from contacting any third party (no third-party CDN,
  // no trackers): only this server, inline/eval scripts the studio needs.
  const CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'DENY');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (req.url.startsWith('/media/')) {
      // User files: never run as a page, even if someone uploads HTML.
      reply.header('content-security-policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    } else {
      reply.header('content-security-policy', CSP);
    }
    if (isHttps(req)) reply.header('strict-transport-security', 'max-age=31536000');
    return payload;
  });

  // One line per media response (package 10, M6), to explain the next stall: file, size,
  // range, time to first byte (headers out), total time, bytes sent, status, aborted.
  app.addHook('onRequest', (req, reply, done) => {
    if (req.url.startsWith('/media/')) {
      const sock = req.raw.socket;
      const m = { t0: process.hrtime.bigint(), b0: sock?.bytesWritten || 0, ttfb: null };
      req.dzMedia = m;
      reply.raw.once('close', () => {
        const ms = (t) => Math.round(Number(t - m.t0) / 1e5) / 10;
        app.log.info({
          media: 'serve', url: req.url, status: reply.statusCode, range: req.headers.range || null,
          size: Number(reply.getHeader('content-length')) || null, ttfbMs: m.ttfb == null ? null : ms(m.ttfb), totalMs: ms(process.hrtime.bigint()),
          sent: Math.max(0, (sock?.bytesWritten || 0) - m.b0), aborted: !reply.raw.writableFinished,
        }, 'media');
      });
    }
    done();
  });
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.dzMedia && req.dzMedia.ttfb == null) req.dzMedia.ttfb = process.hrtime.bigint();
    return payload;
  });

  app.get('/healthz', { logLevel: 'warn' }, async () => ({ ok: true }));

  // Inter for the server pages (sign-in, settings), served by us — no font CDN.
  const fontDir = path.join(path.dirname(require.resolve('@fontsource-variable/inter/package.json')), 'files');
  for (const subset of ['latin', 'cyrillic']) {
    app.get(`/dz/fonts/inter-${subset}.woff2`, (req, reply) => sendFile(req, reply, path.join(fontDir, `inter-${subset}-wght-normal.woff2`), 'font/woff2', { cacheControl: 'public, max-age=31536000, immutable' }));
  }

  // ── Icons (package 11) ──────────────────────────────────────────────────
  // /dz/brand/<file>?v=N is linked from every page; the ?v= changes with the files, so they
  // are kept for a year. The fixed addresses browsers ask for by themselves (/favicon.ico,
  // /apple-touch-icon.png) are kept for a day, so a new icon arrives without a hard reload.
  const brandDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'brand');
  app.get('/dz/brand/:file', (req, reply) => {
    const mime = Object.hasOwn(BRAND_FILES, req.params.file) ? BRAND_FILES[req.params.file] : null;
    if (!mime) return reply.code(404).send({ error: 'Not found' });
    return sendFile(req, reply, path.join(brandDir, req.params.file), mime, { cacheControl: 'public, max-age=31536000, immutable' });
  });
  const DAY = 'public, max-age=86400';
  app.get('/favicon.ico', (req, reply) => sendFile(req, reply, path.join(brandDir, 'favicon.ico'), 'image/x-icon', { cacheControl: DAY }));
  for (const p of ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png']) {
    app.get(p, (req, reply) => sendFile(req, reply, path.join(brandDir, 'apple-touch-icon.png'), 'image/png', { cacheControl: DAY }));
  }
  app.get('/manifest.webmanifest', (req, reply) => reply.header('content-type', 'application/manifest+json').header('cache-control', DAY).send(JSON.stringify({
    name: 'Director', short_name: 'Director', start_url: '/library/studio', display: 'standalone',
    background_color: '#0C0C0D', theme_color: '#0C0C0D',
    icons: [
      { src: '/dz/brand/icon-192.png?v=1', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/dz/brand/icon-512.png?v=1', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  })));

  // ── First start ─────────────────────────────────────────────────────────
  // Creating the admin needs a one-time code printed in the server log and
  // saved to DATA_DIR/setup-code, so nobody else can claim a fresh install.
  // Never through a public tunnel (Cloudflare adds cf-connecting-ip).
  const viaPublicTunnel = (req) => Boolean(req.headers['cf-connecting-ip']);
  const setupCodeFile = path.join(config.dataDir, 'setup-code');
  let setupCode = null;
  if (!auth.hasUsers()) {
    setupCode = fs.existsSync(setupCodeFile) ? fs.readFileSync(setupCodeFile, 'utf8').trim() : newToken().slice(0, 12);
    fs.writeFileSync(setupCodeFile, setupCode, { mode: 0o600 });
    app.log.warn(`First start: open /setup and enter this setup code: ${setupCode} (also in ${setupCodeFile})`);
  }
  app.get('/setup', async (req, reply) => {
    if (auth.hasUsers()) return reply.redirect('/login');
    if (viaPublicTunnel(req)) return html(reply, setupPage({ error: 'Open this page from the local network to create the admin.' }), 403);
    return html(reply, setupPage());
  });
  app.post('/setup', async (req, reply) => {
    if (auth.hasUsers()) return reply.redirect('/login');
    if (viaPublicTunnel(req)) return reply.code(403).send({ error: 'Local network only' });
    const { username, displayName, password, setupCode: code } = req.body || {};
    if (!setupCode || String(code || '').trim() !== setupCode) {
      return html(reply, setupPage({ error: 'Wrong setup code. It is in the server log and in DATA_DIR/setup-code.', values: req.body }), 403);
    }
    try {
      auth.createUser({ username, displayName, password, role: 'admin' });
    } catch (error) {
      if (error instanceof UserError) return html(reply, setupPage({ error: error.message, values: req.body }), 400);
      throw error;
    }
    try { fs.unlinkSync(setupCodeFile); } catch { /* already gone */ }
    setupCode = null;
    const session = await auth.login(username, password, req.headers['user-agent']);
    setSessionCookie(req, reply, session.token);
    return reply.redirect('/settings/providers?notice=welcome');
  });

  // ── Sign in / out ───────────────────────────────────────────────────────
  app.get('/login', async (req, reply) => {
    if (!auth.hasUsers()) return reply.redirect('/setup');
    if (req.user) return reply.redirect(safeNext(req.query.next));
    return html(reply, loginPage({ next: safeNext(req.query.next) }));
  });
  app.post('/login', async (req, reply) => {
    const { username, password, next } = req.body || {};
    const ipKey = `ip:${clientIp(req)}`;
    const userKey = `user:${String(username || '').trim().toLowerCase().slice(0, 64)}`;
    if (throttle.blocked(ipKey) || throttle.blocked(userKey)) {
      return html(reply, loginPage({ error: 'Too many attempts. Try again in 15 minutes.', next: safeNext(next), username }), 429);
    }
    const session = await auth.login(username, password, req.headers['user-agent']);
    if (!session) {
      throttle.fail(ipKey);
      throttle.fail(userKey);
      return html(reply, loginPage({ error: 'Wrong login or password.', next: safeNext(next), username }), 401);
    }
    throttle.reset(userKey);
    setSessionCookie(req, reply, session.token);
    return reply.redirect(safeNext(next));
  });
  app.post('/logout', async (req, reply) => {
    auth.logout(req.cookies?.[SESSION_COOKIE]);
    // Files are kept by the browser for a long time (package 10, M2): signing out clears them.
    reply.header('clear-site-data', '"cache"');
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.redirect('/login');
  });

  // Settings moved into the studio (/settings/<section>, handoff 21); the JSON is further down.
  const requireAdmin = (req, reply) => {
    if (req.user.role !== 'admin') { reply.code(403).send({ error: 'Admin only' }); return false; }
    return true;
  };
  app.get('/dz/settings', (req, reply) => reply.redirect('/settings/account'));

  // ── Text models (LLM) ───────────────────────────────────────────────────
  const llmError = (reply, error) => {
    if (error instanceof LlmError) return reply.code(error.status).send({ error: error.message });
    app.log.error(error);
    return reply.code(500).send({ error: 'Text model error.' });
  };
  app.get('/dz/api/llm/models', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    try { return await llm.list(req.user, { force: req.query?.refresh === '1' && req.user.role === 'admin' }); } catch (error) { return llmError(reply, error); }
  });
  // Adapt a prompt to an image/video model by its prompting notes.
  app.post('/dz/api/prompt/adapt', async (req, reply) => {
    const load = adaptLoad.get(req.user.id) || { running: 0, times: [] };
    load.times = load.times.filter((t) => Date.now() - t < 60_000);
    if (load.running >= 2 || load.times.length >= 20) return reply.code(429).send({ error: 'Too many rewrites at once — wait a moment.' });
    load.running += 1;
    load.times.push(Date.now());
    adaptLoad.set(req.user.id, load);
    // A long Auto-direct (crew passes) outlives a proxy's ~100 s limit: async:true answers at once with a job id to poll.
    if (req.body?.async === true) {
      const id = newId('adj');
      const job = { user: req.user.id, at: Date.now(), status: 'running', result: null, error: null };
      adaptJobs.set(id, job);
      adapter.adapt(req.user, req.body || {}).then((r) => { job.status = 'done'; job.result = r; }, (error) => {
        job.status = 'error';
        job.error = error instanceof AdaptError ? { status: error.status, error: error.message, ...(error.details ? { details: error.details } : {}) } : { status: error.status || 424, error: String(error.message || error).slice(0, 300) };
      }).finally(() => { load.running -= 1; });
      for (const [k, j] of adaptJobs) if (Date.now() - j.at > 15 * 60_000) adaptJobs.delete(k);
      return reply.code(202).send({ job: id });
    }
    try { return await adapter.adapt(req.user, req.body || {}); } catch (error) {
      if (error instanceof AdaptError) return reply.code(error.status).send({ error: error.message, ...(error.details ? { details: error.details } : {}) });
      return llmError(reply, error);
    } finally { load.running -= 1; }
  });
  app.get('/dz/api/prompt/adapt/job/:id', async (req, reply) => {
    const job = adaptJobs.get(String(req.params.id));
    if (!job || job.user !== req.user.id) return reply.code(404).send({ error: 'No such Adapt job.' });
    if (job.status === 'running') return { status: 'running', ms: Date.now() - job.at };
    if (job.status === 'done') return { status: 'done', result: job.result };
    return reply.code(job.error.status || 424).send({ status: 'error', ...job.error });
  });
  // The Astra trace of a run (owner only): every pass, every model call, and for each sentence of the prompt who owns
  // it, who wrote it and what it was made from; plus the clips made from it.
  app.get('/dz/api/astra/traces/:id', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const t = astraTraces.get(req.user.id, String(req.params.id || '').slice(0, 80));
    return t || reply.code(404).send({ error: 'No such trace.' });
  });
  // Only a trace id shape is rendered into the page (Codex x155: no script from the address).
  app.get('/dz/astra/trace/:id', async (req, reply) => {
    const id = String(req.params.id || '');
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return reply.code(404).type('text/plain; charset=utf-8').send('No such trace.');
    return reply.type('text/html; charset=utf-8').header('cache-control', 'private, no-store').header('content-security-policy', "default-src 'self'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'").send(tracePage(id));
  });
  app.get('/dz/api/generations/:id/trace', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const tid = astraTraces.ofGeneration(String(req.params.id || '').slice(0, 80));
    const t = tid ? astraTraces.get(req.user.id, tid) : null;
    return t || reply.code(404).send({ error: 'This clip has no Auto-direct trace.' });
  });
  app.get('/dz/api/prompt/notes', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const n = adapter.notes(String(req.query?.family || ''), req.query?.kind === 'image' ? 'image' : 'video');
    return n || reply.code(404).send({ error: 'No notes' });
  });
  app.post('/dz/api/llm/chat', async (req, reply) => {
    try { return await llm.chat(req.user, req.body || {}); } catch (error) { return llmError(reply, error); }
  });
  // From the studio (JSON): make a text model my default.
  app.post('/dz/api/llm/my-default', async (req, reply) => {
    try { llm.setUserDefault(req.user, req.body?.model); return { ok: true }; } catch (error) { return llmError(reply, error); }
  });

  // ── Provider changes (admin) ────────────────────────────────────────────
  app.get('/dz/api/changes/summary', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    if (req.user.role !== 'admin') return { unseen: 0 };
    return changes.summary();
  });
  // ── Settings (handoff 21) ───────────────────────────────────────────────
  // The pages live in the studio (/settings/<section>); this is their JSON. Admin parts answer
  // 403 to everyone else. Keys and passwords never leave the server: a key shows its last 4.
  const fail = (reply, error, code = 400) => reply.code(code).send({ error: typeof error === 'string' ? error : error.message });
  const userFail = (reply, error) => {
    if (error instanceof UserError) return fail(reply, error);
    throw error;
  };
  const noStore = (reply) => reply.header('cache-control', 'private, no-store');

  // You · Account
  app.get('/dz/api/settings/account', async (req, reply) => {
    noStore(reply);
    const u = req.user;
    return { user: { id: u.id, name: u.display_name, username: u.username, role: u.role, owner: u.id === auth.ownerId() }, spent: generations.spentThisMonth(u), limit: u.monthly_limit_usd ?? null };
  });
  app.post('/dz/api/settings/password', async (req, reply) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!(await auth.checkPassword(req.user.id, currentPassword))) return fail(reply, 'Current password is wrong.');
    try {
      const session = auth.changePassword(req.user.id, newPassword, { newSession: true, userAgent: req.headers['user-agent'] });
      setSessionCookie(req, reply, session.token);
    } catch (error) { return userFail(reply, error); }
    return { ok: true, notice: 'Password changed.' };
  });

  // You · Your text model (and, for an admin, Text models). Own default: POST /dz/api/llm/my-default.
  app.get('/dz/api/settings/text', async (req, reply) => {
    noStore(reply);
    // Provider lists from memory (refreshed in the background) plus this person's ChatGPT models.
    const lists = (await llm.quickList(req.user).catch(() => null)) || llm.cachedList(req.user);
    const isAdmin = req.user.role === 'admin';
    const st = chatgpt.status(req.user);
    // A plan shared with everyone: others see whose it is, not its e-mail.
    const mine = st.shared ? { ...st, shared: { owner: st.shared.owner } } : st;
    return {
      models: lists.models || [], myDefault: lists.myDefault || '', globalDefault: lists.globalDefault || '', default: lists.default || '',
      chatgpt: isAdmin ? st : mine, username: req.user.username, isAdmin,
      ...(isAdmin ? { sources: lists.sources || [], accounts: chatgpt.accounts(), recent: llm.recent(10) } : {}),
    };
  });
  // ChatGPT, each person their own. Connect (POST /dz/settings/chatgpt/connect, a form opened in
  // a new tab) makes the sign-in link; finish takes the address the browser landed on.
  const chatgptFail = (reply, error) => {
    if (error?.status && error.message) return fail(reply, error, error.status >= 500 ? 424 : error.status);
    throw error;
  };
  app.post('/dz/settings/chatgpt/connect', async (req, reply) => {
    const { url } = chatgpt.startConnect(req.user, { fresh: req.body?.fresh === '1' });
    return reply.redirect(url);
  });
  app.post('/dz/api/settings/chatgpt/finish', async (req, reply) => {
    try {
      const r = await chatgpt.finishConnect(req.user, req.body?.callback);
      llm.dropUnusableDefaults();
      return { ok: true, notice: `ChatGPT connected${r.email ? `: ${r.email}` : ''}.` };
    } catch (error) { return chatgptFail(reply, error); }
  });
  // Your own connection, or (admin) someone else's: revoke at OpenAI, then forget.
  app.post('/dz/api/settings/chatgpt/disconnect', async (req, reply) => {
    const target = req.body?.userId ? Number(req.body.userId) : req.user.id;
    if (target !== req.user.id && req.user.role !== 'admin') return fail(reply, 'Not allowed', 403);
    const r = await chatgpt.disconnect(target);
    llm.dropUnusableDefaults();
    return { ok: true, notice: r.revoked ? 'ChatGPT disconnected and revoked at OpenAI.' : 'ChatGPT disconnected here; OpenAI did not confirm the revocation — you can also remove the app in ChatGPT → Settings.' };
  });
  // An admin shares their own plan with everyone here (people without one), or stops.
  app.post('/dz/api/settings/chatgpt/sharing', async (req, reply) => {
    try {
      chatgpt.setShared(req.user, req.body?.sharing === 'all');
      llm.dropUnusableDefaults();
      return { ok: true, notice: req.body?.sharing === 'all' ? 'Your ChatGPT plan is shared with everyone here without their own.' : 'Your ChatGPT plan is yours only now.' };
    } catch (error) { return chatgptFail(reply, error); }
  });

  // Admin · Text models
  app.post('/dz/api/settings/text/default', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    try { llm.setDefault(req.body?.model); return { ok: true, notice: 'Default text model for everyone saved.' }; } catch (error) { return fail(reply, error); }
  });
  app.post('/dz/api/settings/text/try', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const started = Date.now();
    try {
      const r = await llm.chat(req.user, { model: req.body?.model, prompt: req.body?.prompt, purpose: 'settings-test', maxTokens: 1500 });
      return { ok: true, model: r.model, text: r.text, costUsd: r.costUsd, ms: r.ms, usage: r.usage };
    } catch (error) {
      return { ok: false, model: req.body?.model, text: error.message, ms: Date.now() - started };
    }
  });

  // Admin · Providers
  const TEST_MODELS = {
    apimart: { model: 'z-image-turbo', label: 'Z-Image Turbo', price: 'about $0.01', body: (prompt) => ({ prompt, size: '1:1' }) },
    atlas: { model: 'black-forest-labs/flux-schnell', label: 'FLUX.1 schnell', price: 'about $0.003', body: (prompt) => ({ prompt, size: '1024*1024' }) },
  };
  const TEST_PROMPT = 'A red paper boat on a calm lake at sunrise, photo';
  const providerRow = (id, b) => {
    const t = TEST_MODELS[id];
    return {
      ...providers.publicView(id),
      balance: b ? { ok: b.ok, amount: b.amount ?? null, currency: b.currency || null, note: b.note || null, error: b.error || null } : null,
      test: t ? { model: t.label, price: t.price } : null,
    };
  };
  const balanceWords = (name, b) => (!b?.ok ? `${name}: saved.` : b.amount == null ? `${name}: saved, key works.`
    : b.currency === 'CREDITS' ? `${name}: saved, key works — ${Math.round(b.amount).toLocaleString('en-US')} credits left.` : `${name}: saved, key works — balance $${Number(b.amount).toFixed(2)}.`);
  app.get('/dz/api/settings/providers', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    noStore(reply);
    const balances = await fetchBalances(providers);
    return { providers: PROVIDERS.map((p) => providerRow(p.id, balances.find((b) => b.id === p.id))) };
  });
  // Save and check: a new key (or balance key, or proxy) is checked first and saved only if it
  // works — a failed check keeps the old key (screen 06).
  app.post('/dz/api/settings/providers/:id', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const provider = providerById(req.params.id);
    if (!provider) return fail(reply, 'Unknown provider', 404);
    const { apiKey, proxy, enabled, clearKey, billingKey, clearBillingKey } = req.body || {};
    const newKey = String(apiKey || '').trim();
    const newBilling = String(billingKey || '').trim();
    const proxyIn = String(proxy ?? '').trim();
    const proxyError = isMaskedProxy(proxyIn) ? null : validateProxyUrl(proxyIn);
    if (proxyError) return fail(reply, `${provider.name}: ${proxyError}`);
    const current = providers.resolve(provider.id);
    const nextProxy = isMaskedProxy(proxyIn) ? current.proxy : proxyIn;
    const candidate = { ...current, apiKey: newKey || current.apiKey, proxy: nextProxy, billingKey: clearBillingKey ? '' : (newBilling || current.billingKey) };
    // Each new secret is checked on its own (fal.ai reads the balance with the balance key, so a
    // good balance key must not let a bad API key through), and a new proxy with the key.
    const checks = clearKey ? [] : [
      newKey && ['this key', { ...candidate, billingKey: '' }],
      newBilling && ['this balance key', { ...candidate, billingKey: newBilling }],
      !newKey && !newBilling && nextProxy !== current.proxy && candidate.apiKey && ['the key through this proxy', candidate],
    ].filter(Boolean);
    for (const [what, cfg] of checks) {
      try { await provider.balance(cfg); } catch (error) {
        return reply.code(400).send({ error: `${provider.name} did not accept ${what}`, answer: error.message, kept: true });
      }
    }
    providers.save(provider.id, { apiKey: newKey, clearKey: Boolean(clearKey), proxy: proxyIn, enabled: Boolean(enabled), billingKey: newBilling, clearBillingKey: Boolean(clearBillingKey) });
    balanceCache = { at: 0, data: null }; // the header shows the new balance at once
    catalog.refreshAll({ force: true }).catch(() => {}); // keys changed → rebuild the model list
    const b = await balanceOf(providers, provider);
    return { ok: true, provider: providerRow(provider.id, b), notice: clearKey ? `${provider.name}: saved key removed.` : balanceWords(provider.name, b) };
  });
  // Enabled on its own (the switch in the list): key and proxy stay as they are.
  app.post('/dz/api/settings/providers/:id/enabled', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const provider = providerById(req.params.id);
    if (!provider) return fail(reply, 'Unknown provider', 404);
    const on = Boolean(req.body?.enabled);
    providers.save(provider.id, { enabled: on });
    balanceCache = { at: 0, data: null };
    catalog.refreshAll({ force: true }).catch(() => {});
    const b = await balanceOf(providers, provider);
    return { ok: true, provider: providerRow(provider.id, b), notice: `${provider.name}: ${on ? 'on — its models are shown in the studio' : 'off — its models are hidden in the studio'}.` };
  });
  // Test generation: one cheap picture, request → wait → file saved on this server. Paid.
  app.post('/dz/api/settings/test', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const t = TEST_MODELS[req.body?.provider];
    if (!t) return fail(reply, 'This provider has no test.');
    try {
      if (!catalog.model(req.body.provider, t.model)) await catalog.refreshAll({ force: true });
      const { id } = await generations.submit(req.user, {
        providerId: req.body.provider, modelId: t.model, endpoint: `p/${req.body.provider}/${t.model}`, body: t.body(TEST_PROMPT),
      });
      return { ok: true, id };
    } catch (error) {
      if (error instanceof GenerationError) return fail(reply, error, error.status);
      throw error;
    }
  });
  app.get('/dz/api/settings/test/:id', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    noStore(reply);
    try { return generations.result(req.user, req.params.id); } catch (error) {
      if (error instanceof GenerationError) return fail(reply, error, error.status);
      throw error;
    }
  });

  // Admin · Models: these families come first in every model picker, in this order.
  const MAX_RECOMMENDED = 24;
  const modelsView = () => ({ recommended: getRecommended(), families: catalog.families().map((f) => ({ key: f.key, name: f.name, kind: f.kind })), max: MAX_RECOMMENDED });
  app.get('/dz/api/settings/models', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    noStore(reply);
    return modelsView();
  });
  app.post('/dz/api/settings/models', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { action, key } = req.body || {};
    let list = [...getRecommended()];
    if (action === 'add') {
      if (!catalog.families().some((f) => f.key === key)) return fail(reply, 'Unknown model family.');
      if (list.length >= MAX_RECOMMENDED) return fail(reply, `At most ${MAX_RECOMMENDED} families.`);
      if (!list.includes(key)) list.push(key);
    } else if (action === 'remove') {
      list = list.filter((k) => k !== key);
    } else if (action === 'up') {
      const i = list.indexOf(key);
      if (i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    } else if (action === 'reset') {
      list = [...DEFAULT_RECOMMENDED];
    } else {
      return fail(reply, 'Unknown action');
    }
    appSettings.set('recommended', list);
    catalog.requestRebuild();
    return { ok: true, ...modelsView(), notice: 'Saved. The studio shows the new order after a reload.' };
  });

  // Admin · Provider changes. The first page marks everything seen (opening this section).
  app.get('/dz/api/settings/changes', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    noStore(reply);
    const offset = Math.max(0, Number(req.query?.offset) || 0);
    const limit = Math.min(100, Math.max(1, Number(req.query?.limit) || 50));
    const entries = changes.list({ offset, limit });
    const out = { entries, total: changes.count(), summary: changes.summary(), telegram: Boolean(config.telegram?.botToken && config.telegram?.chatId) };
    if (offset === 0) changes.markSeen();
    return out;
  });
  app.post('/dz/api/settings/changes/check', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    // Takes a minute or two (every schema and docs page) — runs in the background.
    catalog.refreshAll({ force: true, docs: true }).catch((error) => app.log.warn(`changes check: ${error.message}`));
    return { ok: true, notice: 'Check started. It takes a minute or two; new changes show up here after it.' };
  });

  // Admin · People
  const parseLimit = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : Math.max(0, Number(v)));
  const personView = (u, owner) => ({ id: u.id, name: u.display_name, username: u.username, role: u.role, limit: u.monthly_limit_usd ?? null, blocked: Boolean(u.disabled), owner: u.id === owner, created_at: u.created_at });
  app.get('/dz/api/settings/people', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    noStore(reply);
    const owner = auth.ownerId();
    return { people: auth.listUsers().map((u) => personView(u, owner)), me: req.user.id };
  });
  app.post('/dz/api/settings/people', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { username, name, password, role, limit } = req.body || {};
    try {
      auth.createUser({ username: String(username || '').trim(), displayName: name, password, role: role === 'admin' ? 'admin' : 'user', monthlyLimitUsd: parseLimit(limit) });
    } catch (error) { return userFail(reply, error); }
    return { ok: true, notice: `Account ${String(username || '').trim()} created.` };
  });
  const personOr404 = (reply, id) => {
    const u = auth.listUsers().find((x) => x.id === id);
    if (!u) fail(reply, 'User not found.', 404);
    return u;
  };
  // Edit: name, role, monthly limit and (optional) a new password. Blocking has its own button.
  app.post('/dz/api/settings/people/:id', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const id = Number(req.params.id);
    const u = personOr404(reply, id);
    if (!u) return;
    const { name, role, limit, newPassword } = req.body || {};
    if (newPassword && id === auth.ownerId() && req.user.id !== id) return fail(reply, 'Only the owner can change the owner’s password.', 403);
    // Checked before anything is saved, so a bad password changes nothing.
    const pwError = newPassword ? auth.validatePassword(newPassword) : null;
    if (pwError) return fail(reply, pwError);
    try {
      auth.updateUser(id, { displayName: name, role, monthlyLimitUsd: parseLimit(limit), disabled: Boolean(u.disabled) });
      if (newPassword) {
        const session = auth.changePassword(id, newPassword, { newSession: id === req.user.id, userAgent: req.headers['user-agent'] });
        if (session) setSessionCookie(req, reply, session.token);
      }
    } catch (error) { return userFail(reply, error); }
    return { ok: true, notice: newPassword ? `${u.display_name}: saved, new password set.` : `${u.display_name}: saved.` };
  });
  app.post('/dz/api/settings/people/:id/block', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const id = Number(req.params.id);
    const u = personOr404(reply, id);
    if (!u) return;
    if (id === req.user.id) return fail(reply, 'You cannot block yourself.');
    const blocked = Boolean(req.body?.blocked);
    try {
      auth.updateUser(id, { displayName: u.display_name, role: u.role, monthlyLimitUsd: u.monthly_limit_usd, disabled: blocked });
    } catch (error) { return userFail(reply, error); }
    return { ok: true, notice: blocked ? `${u.display_name} is blocked and signed out.` : `${u.display_name} can sign in again.` };
  });
  // Delete (soft): cannot sign in, gone from the lists, ChatGPT revoked; their work stays.
  app.delete('/dz/api/settings/people/:id', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const id = Number(req.params.id);
    const u = personOr404(reply, id);
    if (!u) return;
    if (id === req.user.id) return fail(reply, 'You cannot delete your own account.');
    if (id === auth.ownerId()) return fail(reply, 'The owner of this server cannot be deleted.');
    // ChatGPT first: its saved access is removed here before the account goes (revoked at
    // OpenAI where it answers). If that cannot be done now, nothing is deleted.
    chatgpt.cancelPending(id);
    let revoked = true;
    try { revoked = (await chatgpt.disconnect(id)).revoked; } catch (error) { return fail(reply, `Could not remove their ChatGPT connection: ${error.message} Nothing was deleted; try again.`, 503); }
    llm.dropUnusableDefaults();
    try { auth.deleteUser(id); } catch (error) { return userFail(reply, error); }
    return { ok: true, notice: `${u.display_name}’s account is deleted. Their pictures and videos stay on the server; their projects now belong to the owner.${revoked ? '' : ' OpenAI did not confirm revoking their ChatGPT access; it is removed here.'}` };
  });

  // ── JSON for the studio shell ───────────────────────────────────────────
  app.get('/dz/api/me', async (req) => ({ user: { ...publicUser(req.user), budget: generations.budget(req.user) } }));

  let balanceCache = { at: 0, data: null };
  app.get('/dz/api/balances', async (req) => {
    if (req.user.role !== 'admin') return { balances: [] };
    if (!balanceCache.data || Date.now() - balanceCache.at > 60_000 || req.query.fresh) {
      balanceCache = { at: Date.now(), data: await fetchBalances(providers) };
    }
    return { balances: balanceCache.data.map(({ error, ...b }) => ({ ...b, error: error ? 'unavailable' : undefined })) };
  });

  // ── API surface the studio calls ────────────────────────────────────────
  // Legacy upstream services (workflows, agents, apps…) are switched off for good.
  for (const prefix of ['/api/app', '/api/workflow', '/api/agents', '/api/api', '/api/upload-binary', '/api/v1/creative-agent', '/api/v1/get_upload_url', '/api/v1/upload-binary']) {
    app.all(prefix, legacyDisabled);
    app.all(`${prefix}/*`, legacyDisabled);
  }
  app.get('/api/v1/account/balance', async () => ({ balance: null }));

  const sendGenError = (reply, error) => {
    if (error instanceof StoryboardError && error.storyboard) return reply.code(error.status).send({ detail: error.message, error: error.message, storyboard: error.storyboard });
    if (error instanceof GenerationError || error instanceof ProjectError || error instanceof ElementError || error instanceof VideoUpscaleError || error instanceof StoryboardError || error instanceof EditError || error instanceof DirectorError || error instanceof AssistantError) return reply.code(error.status).send({ detail: error.message, error: error.message });
    throw error;
  };
  // Where new work goes: ?project=&folder= (or _dz.project/_dz.folder) → checked ids.
  const contextOf = (user, project, folder) => projects.target(user, project ? String(project) : null, folder ? String(folder) : null);

  // Reference files (images, videos, audio) for generation.
  app.post('/api/v1/upload_file', async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ detail: 'No file' });
    if (!isAllowedUploadMime(file.mimetype)) {
      file.file.resume();
      return reply.code(400).send({ detail: `File type ${file.mimetype} is not allowed` });
    }
    if (generations.uploadBytes(req.user.id) > config.userUploadQuotaBytes) {
      file.file.resume();
      return reply.code(413).send({ detail: 'Upload quota reached. Delete old references or ask the admin.' });
    }
    let ctx;
    try { ctx = contextOf(req.user, req.query.project, req.query.folder); } catch (error) { file.file.resume(); return sendGenError(reply, error); }
    const saved = await generations.saveUpload(req.user, { stream: file.file, mime: file.mimetype, filename: file.filename, truncated: () => file.file.truncated, ...ctx });
    if (!saved) return reply.code(413).send({ detail: 'File is too large (max 500 MB)' });
    return { url: saved.url, file_url: saved.url, id: saved.id };
  });

  // Submit: /api/v1/p/<provider>/<provider model id>[?m=<studio mode>]
  // Models from the catalog get their fields translated for the provider.
  // Catalog variant behind a studio endpoint "p/<provider>/<model>[?m=mode]".
  // Only admins may call a provider model directly (outside the catalog);
  // everyone else goes through the field allowlist and pricing.
  function resolveEndpoint(user, providerId, modelId, mode) {
    const key = `p/${providerId}/${modelId}${mode ? `?m=${mode}` : ''}`;
    // Video upscalers (fal + Atlas): our own spec, only with that provider's key.
    if (isVideoUpscaleEndpoint(providerId, modelId)) {
      const spec = catalog.tools().videoUpscale;
      return !mode && spec?.models.some((m) => m.provider === providerId && m.endpoint === modelId) ? { key, tool: { tool: VIDEO_UPSCALE, kind: 'video' }, video: true } : null;
    }
    // Tools on fal.ai (upscaling): their own field list and price rules.
    if (providerId === 'fal') {
      const tool = falTool(modelId);
      return tool && !mode && catalog.hasTool(tool.tool.id) ? { key, tool } : null;
    }
    // This server's GPU and ElevenLabs on the owner's account: admins only.
    if (ADMIN_ONLY.has(providerId) && user.role !== 'admin') return null;
    const variant = catalog.variant(key);
    if (!variant && user.role !== 'admin') return null;
    if (providerId === 'local' && !variant) return null;
    return { key, variant };
  }

  // The prompt the model gets: what was typed, plus the camera look (camera,
  // lens, focal, aperture, filter, era, light, move) in this model's words and
  // place (src/look.js, memo frontmatter "look").
  // A start frame in the studio body (the same roles as the studio's dzCreate.js roleOf).
  const FIRST_FIELD = /^(first_frame|first_frame_image|start_image|start_frame|start_image_url|first_frame_url)$/;
  function hasStartFrame(variant, body) {
    for (const [name, input] of Object.entries(variant?.model?.inputs || {})) {
      if (input?.field !== 'image' || input.type === 'array') continue;
      const first = FIRST_FIELD.test(name) || (variant.kind === 'video' && /^(image|image_url|img|input_image)$/.test(name));
      if (first && typeof body?.[name] === 'string' && body[name]) return true;
    }
    return false;
  }
  // §4 rule 2 (handoff 17): a camera other than Modern and no start frame — never
  // "adaptive"/"auto" (the model changes the format together with the look): 16:9,
  // or the nearest landscape ratio the model takes. Changes `body` in place.
  function fixFreeRatio(variant, body, look) {
    if (variant?.kind !== 'video' || !cameraOf(look?.camera)?.shot || look.on === false || hasStartFrame(variant, body)) return;
    for (const key of ['aspect_ratio', 'ratio']) {
      if (!/^(adaptive|auto)$/i.test(String(body[key] ?? variant.model?.inputs?.[key]?.default ?? ''))) continue;
      const opts = (variant.model?.inputs?.[key]?.enum || []).map(String);
      const num = (o) => { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(o); return m ? Number(m[1]) / Number(m[2]) : null; };
      const to = opts.includes('16:9') ? '16:9' : opts.filter((o) => num(o) > 1).sort((a, b) => Math.abs(Math.log(num(a) / (16 / 9))) - Math.abs(Math.log(num(b) / (16 / 9))))[0];
      if (to) body[key] = to;
    }
  }

  // The prompt the model gets: what was typed, plus the camera look (camera,
  // lens, focal, aperture, filter, era, light, move) in this model's words and
  // place (src/look.js, memo frontmatter "look"). With a start frame: no camera,
  // lens or aperture words (handoff 17, §4). `body`: the studio body (start frame, ratio).
  function finalPrompt(resolved, prompt, rawLook, body = {}, { directed = false, roles = null } = {}) {
    const variant = resolved?.variant;
    const look = cleanLook(rawLook);
    if (!variant || !look || variant.model?.hasPrompt === false) return { prompt, look: null, memo: null };
    fixFreeRatio(variant, body, look);
    const memo = adapter.memoFor(variant.family, variant.kind === 'image' ? 'image' : 'video');
    const framed = hasStartFrame(variant, body);
    // Seedance 2.5 frames inside the references: the studio's first line names the frames (L42-L45) and stays first.
    const keepFirstLine = Boolean(framed && variant.model?.dzFramesAsRefs);
    return { prompt: renderLook(prompt, look, { kind: variant.kind, memo, framed, keepFirstLine, directed, ratio: body.aspect_ratio || body.ratio || null, placeTag: placeTagOf(prompt, roles || {}) }), look, memo, framed };
  }

  function providerBodyFor(resolved, providerId, modelId, body) {
    if (resolved.tool) return falBody(modelId, body);
    if (!resolved.variant) return body;
    try {
      return toProviderBody(resolved.variant, body);
    } catch (error) {
      if (error instanceof BodyError) throw new GenerationError(error.message);
      throw error;
    }
  }

  // Video upscale: our copy of the video tells size, length and sound; the
  // request is built for the chosen model and checked against its limits.
  async function videoRequest(user, providerId, modelId, raw) {
    let file = generations.mediaFileForUrl(user, raw?.video_url);
    // A filtered video (film / video texture) is upscaled from its clean original: upscalers wipe or wreck grain
    // (atlas 11); the upscale takes the camera over and gets the texture again at its own size.
    const clean = Boolean(file?.hasClean);
    if (clean) {
      const url = String(raw.video_url).replace(/#.*$/, '');
      raw = { ...raw, video_url: `${url}${url.includes('?') ? '&' : '?'}clean=1` };
      file = generations.mediaFileForUrl(user, raw.video_url);
    }
    if (!file || !/^video\//.test(file.mime || '')) throw new VideoUpscaleError('Choose a video to upscale.');
    const info = await videoInfo(file.path);
    if (!info?.width || !info?.duration) throw new VideoUpscaleError('Could not read this video.');
    const full = videoUpscaleBody(providerId, modelId, raw, info);
    return { file, info, full, payload: providerPayload(full), clean };
  }
  // Atlas prices these by the video itself: it gets a copy first (reused by the upscale).
  const videoQuotes = new Map();
  async function videoPrice(user, providerId, modelId, req) {
    const { info, full, payload } = req;
    const output = outputSize(info, full.target);
    const base = { input: { width: info.width, height: info.height, duration: Math.round(info.duration * 10) / 10, fps: info.fps, audio: info.audio }, output: { width: output.width, height: output.height } };
    if (providerId !== 'atlas') {
      const p = videoUpscalePrice(providerId, modelId, full, info);
      return p ? { usd: p.usd, exact: p.exact, source: 'quote', ...base } : null;
    }
    const field = 'video' in payload ? 'video' : 'video_url';
    // A price check never sends the video on its own: only when asked (check) or already there.
    const url = generations.cachedProviderUrl(user, 'atlas', payload[field]) || (req.check ? await generations.providerUrl(user, 'atlas', payload[field]) : null);
    if (!url) return { needsCheck: true, ...base };
    const body = { ...payload, [field]: url };
    const key = JSON.stringify([modelId, body]);
    const hit = videoQuotes.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return { ...hit.value, ...base };
    const q = await providerById('atlas').quote(providers.resolve('atlas'), { model: modelId, body }).catch((error) => { app.log.warn(`video quote ${modelId}: ${error.message}`); return null; });
    const value = q ? { usd: q.usd, exact: q.exact, source: 'quote' } : null;
    if (value) { videoQuotes.set(key, { at: Date.now(), value }); if (videoQuotes.size > 500) videoQuotes.delete(videoQuotes.keys().next().value); }
    return value ? { ...value, ...base } : null;
  }

  // Upscale prices depend on the input size: read it from our copy of the file.
  function toolQuote(user, modelId, providerBody) {
    const file = generations.mediaFileForUrl(user, providerBody.image_url);
    let dims = null;
    try { dims = file && /^image\//.test(file.mime) ? imageSize(file.path) : null; } catch { dims = null; }
    const price = falPrice(modelId, providerBody, dims);
    return price ? { usd: price.usd, exact: price.exact, source: 'quote', output_mp: Math.round(price.outputMp * 10) / 10, input: dims } : null;
  }

  async function priceFor(user, resolved, providerId, modelId, providerBody) {
    if (resolved.tool) return toolQuote(user, modelId, providerBody);
    if (providerId === 'local') return { usd: 0, exact: true, source: 'quote' };
    // "duration: -1" = as long as the video to edit (APIMart video edit): priced by that video's length.
    if (Number(providerBody?.duration) < 0) {
      const src = [providerBody.video_url, ...[].concat(providerBody.video_urls || []), ...[].concat(providerBody.reference_videos || [])].find((u) => typeof u === 'string' && u);
      const file = src ? generations.mediaFileForUrl(user, src) : null;
      const info = file?.path ? await videoInfo(file.path).catch(() => null) : null;
      if (!info?.duration) return null; // unknown length: no price rather than a negative one
      providerBody = { ...providerBody, duration: Math.ceil(info.duration) };
    }
    return quoter.quote({ providerId, modelId, providerBody, variant: resolved.variant });
  }

  // What the model will get: the final prompt (camera look built here, in the
  // model's words and place) and the whole request body — shown in the
  // studio's "Sent to the model" drawer so people can see and experiment.
  const previewThrottle = new Map(); // userId -> [timestamps]
  app.post('/dz/api/prompt/preview', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const t = Date.now();
    const recent = (previewThrottle.get(req.user.id) || []).filter((x) => t - x < 60_000);
    if (recent.length >= 60) return reply.code(429).send({ error: 'Too many previews, slow down.' });
    recent.push(t);
    previewThrottle.set(req.user.id, recent);
    const m = /^p\/([a-z0-9-]+)\/([^?]+)(?:\?m=([\w-]+))?$/i.exec(String(req.body?.endpoint || ''));
    if (!m) return reply.code(400).send({ error: 'Bad endpoint' });
    const [, providerId, modelId, mode] = m;
    const resolved = resolveEndpoint(req.user, providerId, modelId, mode);
    if (!resolved?.variant) return reply.code(404).send({ error: 'Unknown model' });
    const { _dz: _ignored, ...body } = req.body?.body && typeof req.body.body === 'object' ? req.body.body : {};
    const typed = typeof body.prompt === 'string' ? body.prompt : '';
    const built = finalPrompt(resolved, typed, req.body?.look, body, { roles: req.body?.roles });
    if (built.look && built.prompt.trim()) body.prompt = built.prompt;
    const variant = resolved.variant;
    const sent = providerBodyFor(resolved, providerId, modelId, body);
    const promptField = Object.entries(variant.server?.rename || {}).find(([from]) => from === 'prompt')?.[1] || 'prompt';
    return {
      prompt: typeof sent[promptField] === 'string' ? sent[promptField] : null,
      promptField,
      // The provider body exactly as Generate builds it (shown only up to a size).
      body: JSON.stringify(sent).length <= 120_000 ? sent : { note: 'Request too large to show.' },
      model: { provider: providerId, id: variant.providerModel, family: variant.family },
      rules: built.memo ? { memo: built.memo.id, name: built.memo.name, generic: built.memo.generic, place: built.memo.look?.place || 'end', camera: built.memo.look?.camera || null, style: built.memo.look?.style || null } : null,
      hints: [
        // Shot size in the panel and in the text disagree: the panel's is used (6.12).
        ...(built.look && built.memo?.look?.framing && framingConflict(typed, built.look) ? [framingConflict(typed, built.look)] : []),
        ...(built.look ? lookHints(built.look, { kind: variant.kind, aspect: body.aspect_ratio || body.ratio || body.size || null, size: req.body?.size || null }) : []),
        // Focal set, FRAMING on, but no main subject decided (docs/ux/50 §4): no default shot size was added.
        ...(built.memo?.look?.framing && !built.framed && built.look?.on && built.look.focal && built.look.subject === 'none' && !built.look.shot
          ? [`${built.look.focal}mm — shot size not set: the prompt names no main subject. Add one, or use Adapt.`] : []),
      ],
      advice: built.look ? lookAdvice(built.look, { kind: variant.kind, aspect: body.aspect_ratio || body.ratio || body.size || null, size: req.body?.size || null }) : [],
    };
  });

  // Price before generating: { usd, exact, source } — shown next to Generate.
  const quoteThrottle = new Map(); // userId -> [timestamps]
  app.post('/dz/api/quote', async (req, reply) => {
    const t = Date.now();
    const recent = (quoteThrottle.get(req.user.id) || []).filter((x) => t - x < 60_000);
    if (recent.length >= 40) return reply.code(429).send({ error: 'Too many price checks, slow down.' });
    recent.push(t);
    quoteThrottle.set(req.user.id, recent);
    const m = /^p\/([a-z0-9-]+)\/([^?]+)(?:\?m=([\w-]+))?$/i.exec(String(req.body?.endpoint || ''));
    if (!m) return reply.code(400).send({ error: 'Bad endpoint' });
    const [, providerId, modelId, mode] = m;
    const resolved = resolveEndpoint(req.user, providerId, modelId, mode);
    if (!resolved) return reply.code(404).send({ error: 'Unknown model' });
    const { _dz: _ignored, ...body } = req.body?.body && typeof req.body.body === 'object' ? req.body.body : {};
    if (resolved.video) {
      try {
        const vr = await videoRequest(req.user, providerId, modelId, body);
        const p = await videoPrice(req.user, providerId, modelId, { ...vr, check: body.check === true });
        if (p?.needsCheck) { const { needsCheck: _n, ...info } = p; return { price: null, needsCheck: true, info, budget: generations.budget(req.user) }; }
        return { price: p, budget: generations.budget(req.user) };
      } catch (error) {
        if (error instanceof VideoUpscaleError || error instanceof GenerationError) return { price: null, problem: error.message };
        throw error;
      }
    }
    let providerBody;
    try {
      providerBody = providerBodyFor(resolved, providerId, modelId, body);
    } catch (error) {
      if (error instanceof GenerationError) return { price: null, problem: error.message };
      throw error;
    }
    const price = await priceFor(req.user, resolved, providerId, modelId, providerBody);
    // With a monthly limit: what is left now (shown next to the price).
    return { price, budget: generations.budget(req.user) };
  });

  app.post('/api/v1/p/:provider/*', async (req, reply) => {
    try {
      const providerId = req.params.provider;
      const modelId = req.params['*'];
      const resolved = resolveEndpoint(req.user, providerId, modelId, req.query.m);
      if (!resolved) return reply.code(404).send({ detail: 'Unknown model' });
      const { key, variant } = resolved;
      // `_dz`: our own data about the request (which studio, its settings) —
      // stored with the history item, never sent to the provider.
      const { _dz: dz, ...requestBody } = req.body || {};
      const studio = ['create', 'cinema', 'image', 'video', 'upscale', 'director', 'tools'].includes(dz?.studio) ? dz.studio : null;
      const metaText = dz?.meta && typeof dz.meta === 'object' ? JSON.stringify(dz.meta) : null;
      const meta = metaText && metaText.length <= 65_536 ? { ...dz.meta } : null;
      if (meta) delete meta.upscale; // ours, set by the server for video upscales only
      if (meta) delete meta.texture;
      // Reference roles as sent (6.12): kept with the item, with or without a look (Codex x90).
      if (meta) { delete meta.roles; const roles = cleanRoles(dz?.roles); if (Object.keys(roles).length) meta.roles = roles; }
      // Texture filter before generating (Settings): on / off and strength 0–100.
      if (meta && dz?.texture && typeof dz.texture === 'object') {
        const st = Number(dz.texture.strength);
        // "on" only as sent: a missing one means the preset's default (film / video on, digital noise off).
        meta.texture = { ...(typeof dz.texture.on === 'boolean' ? { on: dz.texture.on } : {}), strength: Number.isFinite(st) ? Math.max(0, Math.min(100, Math.round(st))) : TEXTURE_DEFAULT };
      }
      const { projectId, folderId } = contextOf(req.user, dz?.project, dz?.folder);
      if (resolved.video) {
        const vr = await videoRequest(req.user, providerId, modelId, requestBody);
        const price = await videoPrice(req.user, providerId, modelId, { ...vr, check: true });
        // Keep the sound aside for this job (the source may be deleted before it ends).
        let audioFile = null;
        if (vr.info.audio) {
          const name = `${crypto.randomUUID()}.m4a`;
          if (await extractAudio(vr.file.path, path.join(audioDir, name))) audioFile = name;
        }
        if (req.user.monthly_limit_usd != null && !(price && price.exact && Number.isFinite(price.usd))) {
          return reply.code(402).send({ detail: 'No exact price for this upscale, so it is not available with a spending limit.' });
        }
        // The camera and texture of an upscale are the source's, never the client's (Codex x86): a forged look
        // would put a film texture on a plain upload.
        const upMeta = { ...(meta || {}) };
        delete upMeta.look;
        delete upMeta.texture;
        const { id } = await generations.submit(req.user, {
          providerId, modelId, body: vr.payload, endpoint: key, kind: 'video',
          estCostUsd: price?.usd ?? null, estSource: price ? (price.exact ? 'quote' : 'quote~') : null,
          studio: 'upscale',
          meta: { ...upMeta, ...(generations.lookOfUrl(req.user, requestBody.video_url) || {}), upscale: { model: vr.full.tool_model, target: vr.full.target, source: requestBody.video_url, ...(vr.clean ? { clean: true } : {}), input: price?.input || null, output: price?.output || null, audio: vr.info.audio, audio_file: audioFile } },
          projectId, folderId,
        });
        return { request_id: id, id, status: 'processing' };
      }
      let phoneFiles = null; // Phone canvas files of this request (removed if it is never sent)
      let typedPrompt = typeof requestBody.prompt === 'string' ? requestBody.prompt : null;
      // Re-shoot a frame with the chosen camera (handoff 17, §5): the prompt is made here from
      // the look; the new picture keeps that look (so the camera panel can say "Taken from frame").
      if (dz?.reshoot && typeof dz.reshoot === 'object' && variant?.kind === 'image' && !resolved.tool) {
        const look = cleanLook(dz.look);
        const ref = /^[@<]?[\w <>-]{1,20}$/.test(String(dz.reshoot.ref || '')) ? String(dz.reshoot.ref) : '@img1';
        const prompt = reshootPrompt(look, { ratio: [requestBody.aspect_ratio, requestBody.ratio, requestBody.size].find((v) => /^\d+:\d+$/.test(String(v || ''))) || null, ref });
        if (!prompt) return reply.code(400).send({ detail: 'Choose a camera, lens or aperture to re-shoot the frame with.' });
        requestBody.prompt = prompt;
        typedPrompt = prompt; // the history shows the re-shoot prompt, not a placeholder
        const frameUrl = String(dz.reshoot.frame || '').slice(0, 500);
        if (meta) { meta.look = look; meta.reshootOf = frameUrl; }
        // Phone (§5.1): the model gets the frame shrunk to 70 % on a grey canvas, not the frame itself.
        if (isCanvasCamera(look)) {
          const src = generations.mediaFileForUrl(req.user, frameUrl);
          if (!src?.path || !/^image\//.test(src.mime || '')) return reply.code(400).send({ detail: 'The start frame could not be read.' });
          phoneFiles = await phoneTransients(req, reply, src.path, projectId, folderId);
          const swap = (v) => (v === frameUrl ? phoneFiles.canvas : Array.isArray(v) ? v.map(swap) : v);
          for (const k of Object.keys(requestBody)) requestBody[k] = swap(requestBody[k]);
          if (meta) meta.canvas = { source: frameUrl, sourceCopy: phoneFiles.sourceCopy, canvas: phoneFiles.canvas, scale: CANVAS_SCALE };
        }
      } else if (dz?.look && !resolved.tool) {
        // Auto-direct (5.12) runs in the studio before sending (one Adapt call for a ×N batch, its own timeout); a
        // directed prompt already says the focus with the scene's own objects, so the engine adds none on top.
        const directedOk = dz.directed === true;
        // Written from a resolved shot map (shot-map.js): the studio keeps Adapt's optics in meta.directed — the engine
        // then adds no focus of its own (the map already set every layer's focus).
        const mapped = directedOk && dz.meta?.directed?.optics?.shot_map === 'resolved';
        const built = finalPrompt(resolved, typedPrompt || '', dz.look, requestBody, { directed: mapped ? 'map' : directedOk, roles: dz.roles });
        if (built.look) {
          if (built.prompt.trim()) requestBody.prompt = built.prompt;
          if (meta) meta.look = built.look;
        }
      }
      const body = providerBodyFor(resolved, providerId, modelId, requestBody);
      if (resolved.tool && !generations.mediaFileForUrl(req.user, body.image_url)) {
        return reply.code(400).send({ detail: 'Choose an image to upscale.' });
      }
      // The provider's own price for this exact request, or the catalog price.
      const price = await priceFor(req.user, resolved, providerId, modelId, body);
      // A tool price we only assume (fal doesn't publish it) can't back a spending limit.
      if (req.user.monthly_limit_usd != null && resolved.tool && price && !price.exact) {
        return reply.code(402).send({ detail: 'This model has no published price, so it is not available with a spending limit.' });
      }
      if (req.user.monthly_limit_usd != null && !Number.isFinite(price?.usd)) {
        return reply.code(402).send({ detail: 'This model has no known price, so it is not available with a spending limit.' });
      }
      // A clip directed by Astra (a resolved shot map) names its trace, and that trace is the author's own, resolved
      // run; the link is written before the provider is called, so no paid clip is left without it (Codex x152, x155).
      const astraDirected = dz?.directed === true && dz?.meta?.directed?.optics?.shot_map === 'resolved';
      const rawTrace = dz?.meta?.directed?.traceId;
      const traceId = typeof rawTrace === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(rawTrace) ? rawTrace : null;
      if ((astraDirected || rawTrace != null) && (!traceId || astraTraces.status(req.user.id, traceId) !== 'resolved')) return reply.code(409).send({ detail: 'The Auto-direct plan for this clip was not found; nothing was generated. Run Auto-direct again.' });
      const { id } = await generations.submit(req.user, {
        ...(traceId ? { beforeSend: (genId) => astraTraces.link(req.user.id, traceId, genId, typedPrompt, body.prompt) } : {}),
        providerId,
        modelId,
        body,
        endpoint: key,
        kind: variant?.kind || resolved.tool?.kind || null,
        estCostUsd: price?.usd ?? null,
        estSource: !price ? null : price.source === 'quote' ? (price.exact ? 'quote' : 'quote~') : 'estimate',
        studio: studio || (resolved.tool ? 'upscale' : null),
        // The text as typed (speech models get it as "text", not "prompt").
        displayPrompt: typedPrompt,
        meta,
        projectId,
        folderId,
      });
      phoneFiles?.keep();
      return { request_id: id, id, status: 'processing' };
    } catch (error) { return sendGenError(reply, error); }
  });

  // Model thumbnails from Atlas, fetched by the server (through Atlas's proxy)
  // so the browser never talks to third parties. Cached on disk.
  app.get('/dz/thumb', async (req, reply) => {
    const file = await catalog.thumbnail(String(req.query.u || ''));
    if (!file) return reply.code(404).send({ error: 'Not found' });
    return sendFile(req, reply, file.path, file.mime, { cacheControl: 'private, max-age=86400' });
  });

  // Model list for the studio (loaded before the studio code, see app/layout.js).
  app.get('/dz/catalog.js', async (req, reply) => reply
    .type('application/javascript; charset=utf-8')
    // no-store, not no-cache: Cloudflare's "Browser Cache TTL" rewrote no-cache
    // to max-age=14400, so browsers kept a 4-hour-old model list.
    .header('cache-control', 'private, no-store, max-age=0')
    .send(catalog.clientScript(req.user)));

  // Stop a job that is still waiting or running (this server's jobs).
  // Speech to text with ElevenLabs Scribe on the owner's account (admins only):
  // one of our files (library item or upload) → the transcript, words and SRT subtitles.
  app.post('/dz/api/transcribe', async (req, reply) => {
    if (req.user.role !== 'admin') return reply.code(403).send({ detail: 'Admins only.' });
    const cfg = providers.resolve('elevenlabs');
    if (!cfg.enabled || !cfg.apiKey) return reply.code(409).send({ detail: 'ElevenLabs is not set up. Add its key in Settings → Providers.' });
    try {
      const file = generations.mediaFileForUrl(req.user, String(req.body?.url || ''));
      if (!file?.path) return reply.code(404).send({ detail: 'Pick a file from the library or upload one.' });
      if (!/^(audio|video)\//.test(file.mime || '')) return reply.code(400).send({ detail: 'Pick a recording: audio or video.' });
      const model = ['scribe_v3', 'scribe_v2'].includes(req.body?.model) ? req.body.model : 'scribe_v2';
      const out = await elevenlabs.transcribe(cfg, { path: file.path, mime: file.mime, model, diarize: req.body?.diarize === true, language: /^[a-z]{2,3}$/.test(req.body?.language || '') ? req.body.language : '' });
      return { ...out, srt: toSrt(out.words), model };
    } catch (error) {
      req.log.warn(`transcribe: ${error.message}`);
      if (error instanceof ProviderHttpError) return reply.code(424).send({ detail: error.message.slice(0, 300) });
      return sendGenError(reply, error);
    }
  });

  // The look each frame was made with (handoff 17, §4–§5): a picture made here keeps its
  // camera look; an upload or a frame from elsewhere has none (made: false).
  app.post('/dz/api/frames/look', async (req) => {
    const urls = (Array.isArray(req.body?.urls) ? req.body.urls : []).filter((u) => typeof u === 'string').slice(0, 8);
    const frames = urls.map((url) => {
      const m = /^(?:https?:\/\/[^/]+)?\/media\/g\/([A-Za-z0-9_-]+)\//.exec(url);
      if (!m) return { url, made: false, look: null };
      try {
        const row = generations.visibleRow(req.user, m[1]);
        let meta = null;
        try { meta = JSON.parse(row.meta_json || '{}'); } catch { meta = null; }
        // A frame saved from a video has the video's look.
        if (!meta?.look && meta?.frameOf) {
          try { meta = JSON.parse(generations.visibleRow(req.user, meta.frameOf).meta_json || '{}'); } catch { /* the video is gone */ }
        }
        return { url, made: true, look: cleanLook(meta?.look) };
      } catch { return { url, made: false, look: null }; }
    });
    return { frames };
  });

  // Texture filter on a finished video (handoff 17, §6): { on, strength 0–100 }.
  // Re-rendered from the clean original — never a new generation, never a charge.
  const textureBusy = new Set();
  // Defect check (6.12, qc.js): three frames + the prompt to the person's text model that sees pictures. On request
  // only for now (an automatic run would spend text-model money unasked); the result is kept with the video.
  const qcBusy = new Set();
  const qcRecent = new Map(); // userId -> [timestamps]
  app.post('/dz/api/generations/:id/qc', async (req, reply) => {
    try {
      const row = generations.editableRow(req.user, req.params.id);
      if (row.kind !== 'video' || row.status !== 'completed') return reply.code(409).send({ detail: 'Only a finished video can be checked.' });
      const out = JSON.parse(row.outputs_json || '[]')[0];
      const file = out && (out.clean && fs.existsSync(out.clean) ? out.clean : out.path);
      if (!file || !fs.existsSync(file)) return reply.code(409).send({ detail: 'The video file is not available.' });
      const listed = (await llm.quickList(req.user).catch(() => null)) || llm.cachedList(req.user);
      const id = req.body?.llm || listed?.default || '';
      const model = listed?.models?.find((m) => m.id === id);
      if (!model) return reply.code(409).send({ detail: 'Pick a text model in Settings first.' });
      if (!model.vision) return reply.code(409).send({ detail: 'This text model cannot see pictures. Pick one that can (Settings → text model).' });
      if (qcBusy.has(row.id)) return reply.code(409).send({ detail: 'This video is already being checked.' });
      // A result already there is returned unless asked again; at most 30 checks an hour per person (Codex x90).
      if (out.checks?.qc && req.body?.again !== true) return { ok: true, qc: out.checks.qc, borders: out.checks?.borders || null, cached: true };
      const tq = Date.now();
      const recentQc = (qcRecent.get(req.user.id) || []).filter((x) => tq - x < 3_600_000);
      if (recentQc.length >= 30) return reply.code(429).send({ detail: 'Too many defect checks this hour.' });
      qcRecent.set(req.user.id, [...recentQc, tq]);
      qcBusy.add(row.id);
      try {
        const info = await videoInfo(file).catch(() => null);
        const params = JSON.parse(row.params_json || '{}');
        const value = await qualityCheck({ llm, user: req.user, file, duration: info?.duration, prompt: params.prompt || row.prompt || '', model: id });
        if (!generations.setQualityCheck(row.id, out.clean || out.path, value)) return reply.code(409).send({ detail: 'This video changed meanwhile. Try again.' });
        return { ok: true, qc: value, borders: out.checks?.borders || null };
      } finally { qcBusy.delete(row.id); }
    } catch (error) {
      if (error?.status && error.status < 500) return reply.code(error.status).send({ detail: error.message });
      return sendGenError(reply, error);
    }
  });

  app.post('/dz/api/generations/:id/texture', async (req, reply) => {
    try {
      const row = generations.editableRow(req.user, req.params.id);
      if (row.kind !== 'video' || row.status !== 'completed') return reply.code(409).send({ detail: 'Only a finished video has a texture.' });
      const outputs = JSON.parse(row.outputs_json || '[]');
      const out = outputs[0];
      // Modern / Phone videos made before digital noise (5.12) have no texture state yet: start one, off.
      if (out && !out.tex && out.path) {
        const base = textureWanted(row);
        if (base) out.tex = { preset: base.preset, ...(base.mods ? { mods: base.mods } : {}), on: false, strength: base.strength, v: 0 };
      }
      if (!out?.tex) return reply.code(409).send({ detail: 'This video was made without a film or video camera.' });
      if (textureBusy.has(row.id)) return reply.code(409).send({ detail: 'The texture is still being applied.' });
      const st = Number(req.body?.strength);
      // The look parts the video was made with (stored with the texture; none on videos from before 4.12).
      // The look parts from the video's own look (as the upscale does): older records stored mods without the f-number
      // and focal length, which read as f/2.8 (Codex x87). Rows with no look keep what was stored.
      const fresh = textureWanted(row);
      const want = withLensOnly({ preset: out.tex.preset, mods: fresh ? fresh.mods : (out.tex.mods || null), on: req.body?.on !== false, strength: Number.isFinite(st) ? Math.max(0, Math.min(100, Math.round(st))) : out.tex.strength });
      textureBusy.add(row.id);
      let old = null;
      try { old = await texturize(out, want, (Number(out.tex.v) || 1) + 1); } finally { textureBusy.delete(row.id); }
      // Deleted, purged or changed meanwhile: the new file goes, nothing is written.
      if (!generations.setOutputs(row.id, outputs, row.outputs_json)) {
        if (out.path !== out.clean) fs.rmSync(out.path, { force: true });
        return reply.code(409).send({ detail: 'This video changed meanwhile. Try again.' });
      }
      if (old && old !== out.path) fs.rmSync(old, { force: true });
      return { ok: true, texture: { preset: out.tex.preset, on: out.tex.on, strength: out.tex.strength }, url: `/media/g/${row.id}/0-t${out.tex.v}.${out.ext}` };
    } catch (error) { return sendGenError(reply, error); }
  });

  // "Match colour to source" (docs/ux/research/color-fidelity-answers.md, version 1): by button only.
  // The colour anchor is the first picture of the edit chain; the provider's file stays next to the
  // matched one and is one click away ("Show original"). Never a generation, never a charge.
  const colourBusy = new Set();
  const colourCache = new Map(); // `${id}|${raw}|${anchor}|${algo}` -> measurement
  const COLOUR_REASON = {
    missing: "Can't match: the source picture is missing.",
    view: "Can't match: the picture has a different shape than its source.",
    changed: "Can't match: the picture differs too much from its source.",
    unreadable: "Can't match: a picture could not be read.",
  };
  const rawOf = (o) => (o?.color?.raw ? o.color.raw : o);
  // Back along the chain to the first picture: { id, path } or { missing } or null (no source at all).
  function colourAnchor(user, row) {
    let meta = null;
    try { meta = row.meta_json ? JSON.parse(row.meta_json) : null; } catch { meta = null; }
    let url = sourceUrlOf(meta);
    if (!url) return null;
    const seen = new Set([row.id]);
    for (let step = 0; step < 50; step += 1) {
      const g = /^\/media\/g\/([A-Za-z0-9_-]+)/.exec(url);
      if (!g) { // an upload: nothing before it
        const f = generations.mediaFileForUrl(user, url);
        return f?.path && fs.existsSync(f.path) ? { id: (/\/media\/u\/([A-Za-z0-9_-]+)/.exec(url) || [])[1] || url, path: f.path } : { missing: true };
      }
      if (seen.has(g[1])) return { missing: true };
      seen.add(g[1]);
      let parent;
      try { parent = generations.visibleRow(user, g[1]); } catch { return { missing: true }; }
      if (parent.status !== 'completed' || parent.deleted_at) return { missing: true };
      let pm = null;
      try { pm = parent.meta_json ? JSON.parse(parent.meta_json) : null; } catch { pm = null; }
      const up = sourceUrlOf(pm);
      if (!up) {
        const o = rawOf(JSON.parse(parent.outputs_json || '[]')[0]);
        return o?.path && fs.existsSync(o.path) ? { id: parent.id, path: o.path } : { missing: true };
      }
      url = up;
    }
    return { missing: true };
  }
  async function colourMeasure(user, row) {
    const o = JSON.parse(row.outputs_json || '[]')[0];
    const raw = rawOf(o);
    if (!raw?.path || !/^image\//.test(raw.mime || '')) return { state: 'none' };
    const anchor = colourAnchor(user, row);
    if (!anchor) return { state: 'none' };
    if (anchor.missing) return { state: 'unavailable', reason: COLOUR_REASON.missing };
    const key = `${row.id}|${raw.path}|${anchor.path}|${COLOR_ALGO}`;
    let m = colourCache.get(key);
    if (!m) {
      m = await measureColorShift(anchor.path, raw.path);
      colourCache.set(key, m);
      if (colourCache.size > 500) colourCache.delete(colourCache.keys().next().value);
    }
    const base = { anchor: anchor.id, anchorPath: anchor.path, ...m };
    if (!m.ok) return { state: 'unavailable', reason: COLOUR_REASON[m.reason] || COLOUR_REASON.changed, ...base };
    if (o.color) return { state: o.color.on !== false ? 'matched' : 'original', ...base, da: o.color.da, db: o.color.db, shift: o.color.shift };
    if (m.shift < COLOR_MIN_SHIFT) return { state: 'no-shift', ...base };
    return { state: 'ready', ...base };
  }
  // The badge's measurement: the newest unchecked pictures with a source first, one at a time.
  let colourChecking = false;
  let colourAgain = false;
  async function colourCheckBacklog() {
    if (colourChecking) { colourAgain = true; return; }
    colourChecking = true;
    try {
      // Batches of 3 until none is left (at most 60 a run); each measurement yields to other work.
      for (let run = 0, batch = generations.uncheckedColour(7 * 86_400_000, 3); batch.length && run < 20; run += 1, batch = generations.uncheckedColour(7 * 86_400_000, 3)) for (const row of batch) {
        const owner = { id: row.user_id, role: 'user' };
        let o = null;
        try { o = JSON.parse(row.outputs_json || '[]')[0] || null; } catch { o = null; }
        const measured = o?.color?.raw?.path || o?.path || null;
        let value;
        try {
          const m = await colourMeasure(owner, row);
          value = m.state === 'none' ? { v: 1, state: 'none' }
            : m.state === 'unavailable' ? { v: 1, state: 'unavailable', reason: m.reason }
              : { v: 1, state: m.state === 'no-shift' ? 'none' : 'shifted', da: m.da, db: m.db, shift: m.shift, anchor: m.anchor, algo: COLOR_ALGO };
        } catch (error) { value = { v: 1, state: 'unavailable', reason: COLOUR_REASON.unreadable }; app.log.warn(`colour check ${row.id}: ${error.message}`); }
        try { generations.setColourCheck(row.id, measured, value); } catch (error) { app.log.warn(`colour check ${row.id}: ${error.message}`); }
      }
    } finally {
      colourChecking = false;
      if (colourAgain) { colourAgain = false; colourCheckSoon(); }
    }
  }
  function colourCheckSoon() { setTimeout(() => { colourCheckBacklog().catch((error) => app.log.warn(`colour checks: ${error.message}`)); }, 500).unref?.(); }
  if (config.startWorkers !== false) setInterval(colourCheckSoon, 60_000).unref?.();
  const colourView = (c) => {
    const { anchorPath: _p, ok: _o, ...rest } = c;
    return { ...rest, ...(c.da != null ? { words: shiftWords(c.da, c.db) } : {}) };
  };
  app.get('/dz/api/generations/:id/colour', async (req, reply) => {
    try {
      const row = generations.visibleRow(req.user, req.params.id);
      if (row.kind !== 'image' || row.status !== 'completed') return { state: 'none' };
      return colourView(await colourMeasure(req.user, row));
    } catch (error) { return sendGenError(reply, error); }
  });
  // { to: "match" | "original" | "matched" }
  app.post('/dz/api/generations/:id/colour', async (req, reply) => {
    const id = req.params.id;
    try {
      const row = generations.visibleRow(req.user, id);
      // The author only, as in the studio (Codex x70).
      if (row.user_id !== req.user.id) return reply.code(403).send({ detail: 'Only the author can change this picture.' });
      if (row.kind !== 'image' || row.status !== 'completed') return reply.code(409).send({ detail: 'Only a finished picture can be matched.' });
      if (colourBusy.has(id)) return reply.code(409).send({ detail: 'Colour matching is still running.' });
      const to = ['match', 'original', 'matched'].includes(req.body?.to) ? req.body.to : 'match';
      const outputs = JSON.parse(row.outputs_json || '[]');
      const o = outputs[0];
      if (to !== 'match') {
        if (!o?.color?.file) return reply.code(409).send({ detail: 'This picture has no matched colour version.' });
        const on = to === 'matched';
        if ((o.color.on !== false) === on) return { ...colourView(await colourMeasure(req.user, row)), url: generations.result(req.user, id).url };
        const pick = on ? o.color.file : o.color.raw;
        Object.assign(o, { path: pick.path, ext: pick.ext, mime: pick.mime, bytes: pick.bytes });
        o.color = { ...o.color, on, v: (Number(o.color.v) || 1) + 1 };
        if (!generations.setOutputs(id, outputs, row.outputs_json)) return reply.code(409).send({ detail: 'This picture changed meanwhile. Try again.' });
        const fresh = generations.visibleRow(req.user, id);
        return { ...colourView(await colourMeasure(req.user, fresh)), url: generations.result(req.user, id).url };
      }
      // One full-size match at a time on this server (two 4K RGB copies in memory each).
      if (colourBusy.size >= 1) return reply.code(429).send({ detail: 'Another picture is being matched. Try again in a few seconds.' });
      colourBusy.add(id);
      let file = null;
      let committed = false;
      try {
        const m = await colourMeasure(req.user, row);
        if (m.state === 'matched') return { ...colourView(m), url: generations.result(req.user, id).url };
        if (m.state === 'original') return reply.code(409).send({ detail: 'Already matched: switch to it in Versions.' });
        if (m.state === 'none') return reply.code(409).send({ detail: 'This picture was not made from a source picture.' });
        if (m.state === 'unavailable') return reply.code(422).send({ detail: m.reason });
        if (m.state === 'no-shift') return colourView(m);
        const raw = { path: o.path, ext: o.ext, mime: o.mime, bytes: o.bytes };
        const ext = matchedExt(raw.mime);
        // Its own name per match: a stale attempt can never remove a file another one committed.
        file = raw.path.replace(/(\.[a-z0-9]+)$/i, `-c${Date.now().toString(36)}.${ext}`);
        const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp.${ext}`;
        let applied;
        try {
          applied = await applyColorShift(raw.path, tmp, m.da, m.db);
          fs.renameSync(tmp, file);
        } finally { fs.rmSync(tmp, { force: true }); }
        const bytes = fs.statSync(file).size;
        const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
        outputs[0] = { ...o, path: file, ext, mime, bytes,
          color: { on: true, v: 1, raw, file: { path: file, ext, mime, bytes }, anchor: m.anchor, da: m.da, db: m.db, dL: m.dL, shift: m.shift, coverage: m.coverage, cells: m.cells, reducedShare: applied.reducedShare, algo: COLOR_ALGO, at: Date.now() } };
        if (!generations.setOutputs(id, outputs, row.outputs_json)) return reply.code(409).send({ detail: 'This picture changed meanwhile. Try again.' });
        committed = true;
        app.log.info({ gen: id, anchor: m.anchor, da: m.da, db: m.db, coverage: m.coverage }, 'colour matched');
        const fresh = generations.visibleRow(req.user, id);
        return { ...colourView(await colourMeasure(req.user, fresh)), url: generations.result(req.user, id).url };
      } finally {
        colourBusy.delete(id);
        if (file && !committed) fs.rmSync(file, { force: true });
      }
    } catch (error) { return sendGenError(reply, error); }
  });

  // A frame of a video (package 03, §5–§7): { at: "first" | "last" | seconds, save }.
  // save: a new picture next to the video (marked New in the grid); otherwise an
  // upload, for the Start frame of the next video.
  app.post('/dz/api/generations/:id/frame', async (req, reply) => {
    try {
      const row = generations.visibleRow(req.user, req.params.id);
      if (row.kind !== 'video' || row.status !== 'completed') return reply.code(409).send({ detail: 'Only a finished video has frames.' });
      const at = ['first', 'last'].includes(req.body?.at) ? req.body.at : Number.isFinite(Number(req.body?.at)) ? Number(req.body.at) : 'last';
      const file = generations.mediaFile(req.user, 'g', row.id, 0);
      if (!file?.path) return reply.code(404).send({ detail: 'The video file is gone.' });
      const label = at === 'first' ? 'first frame' : at === 'last' ? 'last frame' : `frame at ${Number(at).toFixed(1)} s`;
      // The same place as the video, if it can still take new work (not archived, still a member).
      const { projectId, folderId } = contextOf(req.user, row.project_id, row.folder_id);
      if (req.body?.save) {
        let meta = null;
        try { meta = row.meta_json ? JSON.parse(row.meta_json) : null; } catch { meta = null; }
        const { id } = generations.addLocalEdit(req.user, {
          kind: 'image',
          prompt: row.prompt || '',
          studio: row.studio,
          meta: { frameOf: row.id, at, modelName: `${label[0].toUpperCase()}${label.slice(1)} · ${meta?.modelName || 'video'}` },
          projectId,
          folderId,
          make: () => frameOf(file.path, at),
        });
        return { id };
      }
      const frame = await frameOf(file.path, at);
      try {
        const saved = await generations.saveUpload(req.user, { stream: fs.createReadStream(frame.path), mime: 'image/png', filename: `${String(row.prompt || 'video').slice(0, 40)} – ${label}.png`, projectId, folderId });
        return { url: saved.url };
      } finally { frame.cleanup(); }
    } catch (error) {
      if (error instanceof EditError) return reply.code(422).send({ detail: error.message });
      return sendGenError(reply, error);
    }
  });

  // The picture editor's "Save a copy" (package 12, E7): the flattened picture (an upload the
  // editor just made) becomes a new picture next to the original — same project and folder,
  // the same shot when it came from one. The original is not touched.
  //   { url: upload, from: original url, prompt, project?, folder?, target?: { board, id, kind } }
  app.post('/dz/api/editor/copy', async (req, reply) => {
    try {
      const b = req.body || {};
      const file = generations.mediaFileForUrl(req.user, String(b.url || ''));
      if (!file?.path) return reply.code(404).send({ detail: 'The picture to save is gone. Try again.' });
      if (!/^image\//.test(file.mime || '')) return reply.code(400).send({ detail: 'Only a picture can be saved here.' });
      // Next to the original when it is one of the user's generations, else where the user works now.
      let origin = null;
      const m = /\/media\/g\/([A-Za-z0-9_-]+)/.exec(String(b.from || ''));
      if (m) { try { origin = generations.visibleRow(req.user, m[1]); } catch { origin = null; } }
      const { projectId, folderId } = origin ? contextOf(req.user, origin.project_id, origin.folder_id) : contextOf(req.user, b.project, b.folder);
      const t = b.target && typeof b.target === 'object' ? b.target : null;
      const target = t && typeof t.board === 'string' && typeof t.id === 'string' ? { board: t.board.slice(0, 80), id: t.id.slice(0, 80), kind: typeof t.kind === 'string' ? t.kind.slice(0, 20) : 'shot', step: 'frame' } : null;
      const ext = /png/.test(file.mime) ? 'png' : /webp/.test(file.mime) ? 'webp' : 'jpg';
      const { id } = generations.addLocalEdit(req.user, {
        kind: 'image',
        prompt: String(b.prompt || '').slice(0, 8000),
        studio: origin?.studio || 'image',
        meta: { editorCopyOf: origin?.id || null, from: String(b.from || '').slice(0, 300), modelName: 'Editor · saved copy', ...(target ? { target } : {}) },
        projectId,
        folderId,
        make: async () => ({ path: file.path, ext, mime: file.mime }),
      });
      return { id };
    } catch (error) {
      return sendGenError(reply, error);
    }
  });

  // Try a failed job again (package 03, §3.3 "Retry"): the same provider body,
  // model, studio, settings and place; priced and limited like a new request.
  app.post('/dz/api/generations/:id/retry', async (req, reply) => {
    try {
      const { row, meta, body } = generations.retrySource(req.user, req.params.id);
      const m = /^p\/([a-z0-9-]+)\/([^?]+)(?:\?m=([\w-]+))?$/.exec(String(row.endpoint || ''));
      if (!m) return reply.code(409).send({ detail: 'This generation cannot be tried again here.' });
      const resolved = resolveEndpoint(req.user, row.provider, row.provider_model, m[3]);
      if (!resolved || resolved.video) return reply.code(409).send({ detail: 'This model is not available any more.' });
      const { projectId, folderId } = contextOf(req.user, row.project_id, row.folder_id);
      // A Phone re-shoot gets its own new canvas from the start frame (the old job's files are gone).
      let phoneFiles = null;
      if (meta?.canvas) {
        const src = generations.mediaFileForUrl(req.user, meta.canvas.source);
        if (!src?.path || !/^image\//.test(src.mime || '')) return reply.code(409).send({ detail: 'The start frame of this Phone re-shoot is gone, so it cannot be tried again.' });
        phoneFiles = await phoneTransients(req, reply, src.path, projectId, folderId);
        const old = meta.canvas.canvas;
        const swap = (v) => (v === old ? phoneFiles.canvas : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
        for (const k of Object.keys(body)) body[k] = swap(body[k]);
        meta.canvas = { ...meta.canvas, sourceCopy: phoneFiles.sourceCopy, canvas: phoneFiles.canvas };
      }
      const price = await priceFor(req.user, resolved, row.provider, row.provider_model, body);
      if (req.user.monthly_limit_usd != null && resolved.tool && price && !price.exact) {
        return reply.code(402).send({ detail: 'This model has no published price, so it is not available with a spending limit.' });
      }
      if (req.user.monthly_limit_usd != null && !Number.isFinite(price?.usd)) {
        return reply.code(402).send({ detail: 'This model has no known price, so it is not available with a spending limit.' });
      }
      const { id } = await generations.submit(req.user, {
        providerId: row.provider,
        modelId: row.provider_model,
        body,
        endpoint: row.endpoint,
        kind: row.kind,
        estCostUsd: price?.usd ?? null,
        estSource: !price ? null : price.source === 'quote' ? (price.exact ? 'quote' : 'quote~') : 'estimate',
        studio: row.studio,
        displayPrompt: row.prompt,
        meta: meta ? { ...meta, retryOf: row.id } : { retryOf: row.id },
        projectId,
        folderId,
      });
      phoneFiles?.keep();
      return { request_id: id, id, status: 'processing' };
    } catch (error) { return sendGenError(reply, error); }
  });

  app.post('/api/v1/predictions/:id/cancel', async (req, reply) => {
    try { return await generations.cancel(req.user, req.params.id); } catch (error) {
      if (error.status && !(error instanceof GenerationError)) return reply.code(error.status >= 500 ? 424 : error.status).send({ detail: error.message, error: error.message });
      return sendGenError(reply, error);
    }
  });
  // This server: is the bridge up, what is waiting or running (admins).
  app.get('/dz/api/local/status', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    if (req.user.role !== 'admin' || !localConfigured()) return reply.code(404).send({ error: 'Not found' });
    try { return await local.status(); } catch (error) { return { ok: false, error: error.message }; }
  });
  app.get('/api/v1/predictions/:id/result', async (req, reply) => {
    try { return generations.result(req.user, req.params.id); } catch (error) { return sendGenError(reply, error); }
  });
  app.delete('/api/v1/predictions/:id/media', async (req, reply) => {
    try { return generations.trash(req.user, req.params.id); } catch (error) { return sendGenError(reply, error); }
  });
  app.get('/api/v1/history', async (req, reply) => {
    try { return generations.history(req.user, req.query); } catch (error) { return sendGenError(reply, error); }
  });
  // The counters on the gallery filters (package 14, 3.11).
  app.get('/api/v1/history/counts', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    try { return generations.historyCounts(req.user, req.query); } catch (error) { return sendGenError(reply, error); }
  });
  // The Tasks drawer (package 14, A4): running, waiting, ended in the last hour — each with the
  // place it was started (a shot or group by its name, the project).
  app.get('/dz/api/tasks', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const list = generations.tasks(req.user);
    const boards = new Map();
    const boardOf = (id) => {
      if (!boards.has(id)) { try { boards.set(id, storyboards.get(req.user, id).storyboard); } catch { boards.set(id, null); } }
      return boards.get(id);
    };
    // Only the projects this user is in (a project they left is not named).
    const mine = new Set(projects.memberProjectIds(req.user.id));
    const projectRows = new Map(db.prepare('SELECT id, slug, name FROM projects').all().filter((p) => mine.has(p.id)).map((p) => [p.id, p]));
    const items = list.map((t) => {
      let place = null;
      if (t.target?.board) {
        const sb = boardOf(t.target.board);
        if (sb) {
          let n = 0;
          let shot = null;
          for (const sc of sb.scenes || []) for (const x of (sb.shots || []).filter((y) => y.scene === sc.id)) { n += 1; if (x.id === t.target.id) shot = n; }
          const group = (sb.mood?.items || []).find((x) => x.type === 'frame' && x.id === t.target.id);
          place = { board: sb.id, film: sb.name || 'Storyboard', kind: shot ? 'shot' : group ? 'group' : null, id: t.target.id,
            label: shot ? `Shot ${shot}` : group ? group.name || 'Group' : sb.name || 'Storyboard', project_id: sb.project_id || null };
        }
      }
      const pid = place?.project_id || t.project_id;
      const project = pid && projectRows.get(pid) ? { id: pid, slug: projectRows.get(pid).slug, name: projectRows.get(pid).name } : null;
      return { ...t, place, project };
    });
    return { items };
  });
  app.post('/api/v1/predictions/:id/move', async (req, reply) => {
    try { return generations.move(req.user, req.params.id, { project: req.body?.project || null, folder: req.body?.folder || null }); } catch (error) { return sendGenError(reply, error); }
  });
  app.post('/api/v1/predictions/:id/copy', async (req, reply) => {
    try { return await generations.copy(req.user, req.params.id, { project: req.body?.project || null, folder: req.body?.folder || null }); } catch (error) { return sendGenError(reply, error); }
  });
  // Many at once: { action: move|copy|trash|restore|purge, ids: [...], project?, folder? }.
  app.post('/api/v1/predictions/batch', async (req, reply) => {
    try { return await generations.batch(req.user, req.body || {}); } catch (error) { return sendGenError(reply, error); }
  });
  app.post('/api/v1/predictions/:id/like', async (req, reply) => {
    try { return generations.like(req.user, req.params.id, req.body?.liked !== false); } catch (error) { return sendGenError(reply, error); }
  });
  app.post('/api/v1/predictions/:id/restore', async (req, reply) => {
    try { return generations.restore(req.user, req.params.id); } catch (error) { return sendGenError(reply, error); }
  });
  app.delete('/api/v1/predictions/:id', async (req, reply) => {
    try { return generations.purge(req.user, req.params.id); } catch (error) { return sendGenError(reply, error); }
  });
  app.post('/api/v1/uploads/delete', async (req, reply) => {
    try { return generations.deleteUploads(req.user, req.body?.ids); } catch (error) { return sendGenError(reply, error); }
  });
  app.get('/api/v1/uploads', async (req, reply) => {
    try { return generations.uploads(req.user, req.query); } catch (error) { return sendGenError(reply, error); }
  });

  // ── Projects ────────────────────────────────────────────────────────────
  const projectRoute = (fn) => async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    try { return await fn(req, reply); } catch (error) { return sendGenError(reply, error); }
  };
  app.get('/dz/api/projects', projectRoute((req) => ({ projects: projects.list(req.user), colors: projects.colors })));
  app.post('/dz/api/projects', projectRoute((req) => projects.create(req.user, req.body || {})));
  app.get('/dz/api/projects/:id', projectRoute((req) => projects.details(req.user, req.params.id)));
  app.patch('/dz/api/projects/:id', projectRoute((req) => projects.update(req.user, req.params.id, req.body || {})));
  app.post('/dz/api/projects/:id/touch', projectRoute((req) => projects.touch(req.user, req.params.id)));
  app.post('/dz/api/projects/:id/members', projectRoute((req) => projects.addMember(req.user, req.params.id, req.body?.username)));
  app.delete('/dz/api/projects/:id/members/:userId', projectRoute((req) => projects.removeMember(req.user, req.params.id, req.params.userId)));
  app.post('/dz/api/projects/:id/folders', projectRoute((req) => projects.createFolder(req.user, req.params.id, req.body || {})));
  app.patch('/dz/api/folders/:id', projectRoute((req) => projects.updateFolder(req.user, req.params.id, req.body || {})));
  app.delete('/dz/api/folders/:id', projectRoute((req) => projects.deleteFolder(req.user, req.params.id)));
  // ── Elements (Library or project; copies between them) ────────────────
  // Assistants (side chat) and chats with them.
  app.get('/dz/api/assistants', projectRoute((req) => assistants.list(req.user, req.query)));
  app.post('/dz/api/assistants', projectRoute((req) => assistants.create(req.user, req.body || {})));
  app.patch('/dz/api/assistants/:id', projectRoute((req) => assistants.update(req.user, req.params.id, req.body || {})));
  app.delete('/dz/api/assistants/:id', projectRoute((req) => assistants.remove(req.user, req.params.id)));
  app.post('/dz/api/assistants/:id/files', projectRoute((req) => assistants.addFile(req.user, req.params.id, req.body || {})));
  app.get('/dz/api/assistants/:id/files/:fileId', projectRoute((req) => assistants.fileText(req.user, req.params.id, req.params.fileId)));
  app.delete('/dz/api/assistants/:id/files/:fileId', projectRoute((req) => assistants.removeFile(req.user, req.params.id, req.params.fileId)));
  app.get('/dz/api/assistants/:id/chats', projectRoute((req) => assistants.chats(req.user, req.params.id)));
  app.post('/dz/api/assistants/:id/chats', projectRoute((req) => assistants.newChat(req.user, req.params.id)));
  app.get('/dz/api/chats/:id', projectRoute((req) => assistants.getChat(req.user, req.params.id)));
  app.delete('/dz/api/chats/:id', projectRoute((req) => assistants.removeChat(req.user, req.params.id)));
  app.patch('/dz/api/chats/:id', projectRoute((req) => assistants.renameChat(req.user, req.params.id, req.body || {})));
  // Dictation in the chat (package 15, C6): a short recording → its text, which only ever goes
  // into the message field. Which recogniser to use waits for Denis's choice (the connected
  // ChatGPT plan can't do it); nothing paid is called until then.
  // Recognised with ElevenLabs Scribe on the owner's key (Denis's choice, 22.11); never with the
  // ChatGPT plan, which can't do it. Up to 25 MB (about 20 minutes of speech).
  app.post('/dz/api/speech', async (req, reply) => {
    const cfg = providers.resolve('elevenlabs');
    let file;
    try { file = await req.file({ limits: { fileSize: 25 * 1024 * 1024, files: 1 } }); } catch { file = null; }
    if (!file?.file) return reply.code(400).send({ detail: 'Send the recording.' });
    if (!cfg.enabled || !cfg.apiKey) { file.file.resume(); return reply.code(409).send({ detail: 'ElevenLabs is not set up. Add its key in Settings → Providers.' }); }
    const mime = /^(audio|video)\/[a-z0-9.+-]+/i.exec(file.mimetype || '')?.[0] || 'audio/webm';
    const dir = path.join(config.dataDir, 'speech');
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `${crypto.randomUUID()}.${/mp4|m4a|aac/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm'}`);
    try {
      const buf = await file.toBuffer();
      if (file.file.truncated) return reply.code(413).send({ detail: 'The recording is too long.' });
      if (buf.length < 200) return reply.code(400).send({ detail: 'The recording is empty.' });
      fs.writeFileSync(tmp, buf);
      const out = await elevenlabs.transcribe(cfg, { path: tmp, mime, name: path.basename(tmp), model: 'scribe_v2' });
      return { text: out.text.trim(), language: out.language };
    } catch (error) {
      req.log.warn(`speech: ${error.message}`);
      if (error instanceof ProviderHttpError) return reply.code(424).send({ detail: error.message.slice(0, 300) });
      return reply.code(error.statusCode === 413 ? 413 : 500).send({ detail: error.statusCode === 413 ? 'The recording is too long.' : 'Could not recognise the speech.' });
    } finally { fs.rm(tmp, { force: true }, () => {}); }
  });
  // Text of a PDF for an assistant's knowledge (package 15, C4): the file is read here and only
  // its text goes back; the PDF itself is not kept.
  app.post('/dz/api/pdf-text', async (req, reply) => {
    let file;
    try { file = await req.file({ limits: { fileSize: 30 * 1024 * 1024, files: 1 } }); } catch { file = null; }
    if (!file?.file) return reply.code(400).send({ detail: 'Pick a PDF file.' });
    try {
      const buf = await file.toBuffer();
      if (file.file.truncated) return reply.code(413).send({ detail: 'This PDF is too big (up to 30 MB).' });
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return reply.code(400).send({ detail: 'This is not a PDF file.' });
      return await pdfText(buf);
    } catch (error) {
      if (error instanceof PdfError) return reply.code(error.status).send({ detail: error.message });
      if (error.statusCode === 413) return reply.code(413).send({ detail: 'This PDF is too big (up to 30 MB).' });
      req.log.warn(`pdf-text: ${error.message}`);
      return reply.code(500).send({ detail: 'This PDF could not be read.' });
    }
  });
  app.post('/dz/api/chats/:id/restore', projectRoute((req) => assistants.restoreChat(req.user, req.params.id)));
  app.post('/dz/api/assistants/:id/duplicate', projectRoute((req) => assistants.duplicate(req.user, req.params.id)));
  app.post('/dz/api/chats/:id/messages', projectRoute((req) => assistants.send(req.user, req.params.id, req.body || {})));
  // Storyboards (AI Director).
  app.get('/dz/api/storyboards', projectRoute((req) => storyboards.list(req.user, req.query)));
  app.post('/dz/api/storyboards', projectRoute((req) => storyboards.create(req.user, req.body || {})));
  app.get('/dz/api/storyboards/:id', projectRoute((req) => storyboards.get(req.user, req.params.id)));
  app.patch('/dz/api/storyboards/:id', projectRoute((req) => storyboards.update(req.user, req.params.id, req.body || {})));
  app.delete('/dz/api/storyboards/:id', projectRoute((req) => storyboards.remove(req.user, req.params.id)));
  app.post('/dz/api/storyboards/:id/media', projectRoute((req) => storyboards.media(req.user, req.params.id, req.body || {})));
  // Picked shot videos → one video (made here with ffmpeg, free; shows in the Library).
  app.post('/dz/api/storyboards/:id/stitch', projectRoute((req) => storyboards.stitchShots(req.user, req.params.id, req.body || {})));
  // The last frame of a shot's video → the next shot's start frame.
  app.post('/dz/api/storyboards/:id/continue', projectRoute((req) => storyboards.continueShot(req.user, req.params.id, req.body || {})));
  // The storyboard as a page to print or save as PDF.
  app.get('/dz/storyboards/:id/print', async (req, reply) => {
    try {
      const { storyboard } = storyboards.get(req.user, req.params.id);
      return reply.type('text/html; charset=utf-8').header('cache-control', 'private, no-store').send(storyboardPage(storyboard, { aspect: req.query?.aspect }));
    } catch (error) {
      if (error instanceof StoryboardError || error instanceof ProjectError) return reply.code(error.status).type('text/plain').send(error.message);
      throw error;
    }
  });
  // Storyboard entry window (package 05, §4.2): the price of sorting, and the sorting itself.
  app.post('/dz/api/storyboards/sort/quote', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    try { return await filmSort.quote(req.user, req.body || {}); } catch (error) { if (error instanceof LlmError) return llmError(reply, error); return reply.code(error.status || 400).send({ error: error.message }); }
  });
  const sortLoad = new Map(); // userId -> { running, times[] } (its own limit, not the plan's)
  app.post('/dz/api/storyboards/sort', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const load = sortLoad.get(req.user.id) || { running: 0, times: [] };
    load.times = load.times.filter((t) => Date.now() - t < 60_000);
    if (load.running >= 1 || load.times.length >= 6) return reply.code(429).send({ error: 'Already sorting — wait a moment.' });
    load.running += 1;
    load.times.push(Date.now());
    sortLoad.set(req.user.id, load);
    try { return await filmSort.sort(req.user, req.body || {}); } catch (error) {
      if (error instanceof LlmError) return llmError(reply, error);
      if (error instanceof SortError) return reply.code(error.status).send({ error: error.message });
      return sendGenError(reply, error);
    } finally { load.running -= 1; }
  });

  // The AI Director plans the shots and saves them into the storyboard.
  app.post('/dz/api/storyboards/:id/plan', async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const load = planLoad.get(req.user.id) || { running: 0, times: [] };
    load.times = load.times.filter((t) => Date.now() - t < 60_000);
    if (load.running >= 1 || load.times.length >= 6) return reply.code(429).send({ error: 'A plan is already being written — wait a moment.' });
    load.running += 1;
    load.times.push(Date.now());
    planLoad.set(req.user.id, load);
    try {
      const body = req.body || {};
      storyboards.checkRev(req.user, req.params.id, body.rev); // before spending a text-model call
      const plan = await director.plan(req.user, body);
      const { storyboard } = storyboards.applyPlan(req.user, req.params.id, Number(body.rev), plan);
      return { storyboard, plan: { memos: plan.memos, llm: plan.llm, costUsd: plan.costUsd, ms: plan.ms } };
    } catch (error) {
      if (error instanceof LlmError) return llmError(reply, error);
      return sendGenError(reply, error);
    } finally { load.running -= 1; }
  });
  app.get('/dz/api/elements', projectRoute((req) => elements.list(req.user, req.query)));
  app.post('/dz/api/elements', projectRoute((req) => elements.create(req.user, req.body || {})));
  app.patch('/dz/api/elements/:id', projectRoute((req) => elements.update(req.user, req.params.id, req.body || {})));
  app.delete('/dz/api/elements/:id', projectRoute((req) => elements.remove(req.user, req.params.id)));
  app.post('/dz/api/elements/:id/copy', projectRoute((req) => elements.copy(req.user, req.params.id, { project: req.body?.project || null, duplicate: req.body?.duplicate === true })));
  app.post('/dz/api/elements/:id/sync', projectRoute((req) => elements.sync(req.user, req.params.id)));

  // Names to add people to a project (signed-in users only; no roles, no limits).
  app.get('/dz/api/users', projectRoute(() => ({ users: projects.users() })));
  // Tools that depend on a provider key (e.g. Upscale on fal.ai), for the
  // studio to notice a key added after the page was loaded.
  app.get('/dz/api/tools', async (req, reply) => reply.header('cache-control', 'private, no-store').send({ tools: catalog.tools() }));

  // Models from the studio's built-in catalog have no provider yet.
  app.all('/api/v1/*', async (req, reply) => reply.code(404).send({
    detail: 'This model is not available from your providers. Pick a model from APIMart or Atlas.',
  }));

  // ── Files: only people who may see them can open them ───────────────────
  // A stored file never changes under its URL (package 10, M2): the browser keeps it for a
  // year without asking again (private: never in a shared cache; the access check runs
  // whenever the browser does ask). ?w=480 → a small webp preview (a video's first frame);
  // ?play=1 → a heavy video's lighter playback copy once it exists (else the original);
  // ?strip=12 → twelve frames of a video in one webp, for the player's frame strip.
  const MEDIA_CACHE = 'private, max-age=31536000, immutable';
  const sendMedia = async (req, reply, f) => {
    const download = req.query.download === '1';
    // ?info=1 → the original's size (and a video's length): the large view shows a screen-size
    // copy, a composer chip shows a video's length without loading the video.
    if (req.query.info === '1') {
      let dims = null;
      try {
        if (String(f.mime).startsWith('image/')) {
          // As shown: a JPEG turned by its EXIF orientation (5–8) swaps width and height.
          const m = await sharp(f.path, { limitInputPixels: false }).metadata().catch(() => null);
          dims = m?.width ? (m.orientation >= 5 ? { width: m.height, height: m.width } : { width: m.width, height: m.height }) : imageSize(f.path);
        } else if (String(f.mime).startsWith('video/')) dims = await media.videoInfo(f.path);
      } catch { dims = null; }
      let bytes = 0;
      try { bytes = fs.statSync(f.path).size; } catch { /* gone */ }
      return reply.header('cache-control', MEDIA_CACHE).send({ width: dims?.width || null, height: dims?.height || null, duration: dims?.duration || null, bytes });
    }
    if (req.query.strip && !download && String(f.mime).startsWith('video/')) {
      const strip = await media.stripFor(f.path);
      if (strip) return sendFile(req, reply, strip, 'image/webp', { cacheControl: MEDIA_CACHE });
      return reply.code(404).header('cache-control', 'no-store').send({ error: 'No frames' });
    }
    if (Object.hasOwn(req.query, 'w') && !download) {
      if (!(Number(req.query.w) > 0)) return reply.code(400).header('cache-control', 'no-store').send({ error: 'Bad preview width' });
      const t = await thumbs.thumbFor(f.path, f.mime, req.query.w);
      if (t === 'busy') return reply.code(503).header('retry-after', '5').header('cache-control', 'no-store').send({ error: 'Previews are busy, try again.' });
      if (t) { thumbs.touch(t); return sendFile(req, reply, t, 'image/webp', { cacheControl: MEDIA_CACHE }); }
      if (String(f.mime).startsWith('video/')) return reply.code(404).header('cache-control', 'no-store').send({ error: 'No preview' });
      // No preview could be made (e.g. a picture over the preview pixel limit): never the original
      // in its place — the large view loads the original only on purpose.
      return reply.code(404).header('cache-control', 'no-store').send({ error: 'No preview' });
    }
    // ?play=1 only points somewhere (each URL keeps one set of bytes, so ranges never mix):
    // to ?play=<key> once the lighter copy exists, else to the original itself.
    if (req.query.playinfo === '1' && String(f.mime).startsWith('video/')) {
      const key = await media.playbackKey(f.path);
      return reply.header('cache-control', 'no-store').send({ copy: Boolean(key) });
    }
    if (req.query.play && !download && String(f.mime).startsWith('video/')) {
      const base = req.raw.url.split('?')[0];
      if (req.query.play === '1') {
        const key = await media.playbackKey(f.path);
        return reply.code(302).header('cache-control', key ? 'private, max-age=86400' : 'private, max-age=30')
          .header('location', key ? `${base}?play=${key}` : base).send();
      }
      const copy = media.playbackByKey(f.path, req.query.play);
      if (copy) return sendFile(req, reply, copy, 'video/mp4', { cacheControl: MEDIA_CACHE });
      return reply.code(302).header('cache-control', 'no-store').header('location', base).send(); // an old copy: the original
    }
    return sendFile(req, reply, f.path, f.mime, { download, cacheControl: MEDIA_CACHE });
  };
  app.get('/media/u/:file', async (req, reply) => {
    const f = generations.mediaFile(req.user, 'u', req.params.file.split('.')[0]);
    if (!f) return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' });
    return sendMedia(req, reply, f);
  });
  app.get('/media/g/:id/:file', async (req, reply) => {
    // "0.mp4", or "0-t3.mp4" (a texture version): the index is the number in front.
    const f = generations.mediaFile(req.user, 'g', req.params.id, String(Number.parseInt(req.params.file, 10) || 0));
    if (!f) return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' });
    // An older texture version: never other bytes under its link — sent on to the current one.
    const tv = /^\d+-t(\d+)\./.exec(req.params.file);
    // The same for a colour-matched picture (-c<n>): an old link goes on to the current version.
    const cv = /^\d+-c(\d+)\./.exec(req.params.file);
    // A link without a version to a matched picture goes on to the current one too (Codex x70).
    if ((cv && f.colorV && Number(cv[1]) !== Number(f.colorV)) || (cv && !f.colorV) || (!cv && !tv && f.colorV)) {
      const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      const n = Number.parseInt(req.params.file, 10) || 0;
      return reply.code(302).header('cache-control', 'no-store').header('location', `/media/g/${req.params.id}/${n}${f.colorV ? `-c${f.colorV}` : ''}.${f.ext || req.params.file.split('.').pop()}${q}`).send();
    }
    if (tv && f.tex && Number(tv[1]) !== Number(f.tex)) {
      const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      return reply.code(302).header('cache-control', 'no-store').header('location', `/media/g/${req.params.id}/${Number.parseInt(req.params.file, 10) || 0}-t${f.tex}.${f.ext}${q}`).send();
    }
    return sendMedia(req, reply, f);
  });

  // ── Catalog refresh: on start, daily, and on demand (admin) ─────────────
  app.post('/dz/api/catalog/refresh', async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    await catalog.refreshAll({ force: true });
    return { ok: true, ...catalog.stats() };
  });

  // ── Everything else → studio ────────────────────────────────────────────
  await app.register(httpProxy, {
    upstream: config.studioUrl,
    prefix: '/',
    rewritePrefix: '/',
    http2: false,
    replyOptions: {
      rewriteRequestHeaders: (req, headers) => {
        const { cookie: _c, 'x-api-key': _k, ...rest } = headers;
        return rest;
      },
    },
  });

  app.addHook('onReady', async () => {
    if (config.startWorkers === false) return;
    generations.start();
    catalog.refreshAll().catch(() => {});
    setInterval(() => catalog.refreshAll().catch(() => {}), 3_600_000).unref();
  });
  app.addHook('onClose', async () => { generations.stop(); chatgpt.closeListener(); db.close(); });
  return app;
}

async function legacyDisabled(req, reply) {
  return reply.code(410).send({ error: 'This feature is not part of this build.' });
}
