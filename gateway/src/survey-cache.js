// Picture surveys (crew A) kept per user: the same picture with the same role, survey version and model is surveyed
// once (crew-spec-v3.md §7). Media files are immutable by id, so the key is the media path, not its bytes.
// Atomic writes, concurrent misses share one call, 7-day expiry, a size cap per user. Survey text is not logged.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TTL_MS = 7 * 24 * 3600_000;
const MAX_PER_USER = 2000;

export function createSurveyCache({ dir }) {
  const inflight = new Map();
  const mem = new Map();
  const userDir = (uid) => path.join(dir, String(uid).replace(/[^a-zA-Z0-9_-]/g, '_'));
  const keyOf = ({ uid, media, role, version, model }) => crypto.createHash('sha256').update(JSON.stringify([uid, media, role || '', version, model || ''])).digest('hex');
  function read(uid, key) {
    const m = mem.get(key);
    if (m && Date.now() - m.at < TTL_MS) return m.value;
    try {
      const file = path.join(userDir(uid), `${key}.json`);
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs > TTL_MS) { fs.rmSync(file, { force: true }); return null; }
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      mem.set(key, { at: st.mtimeMs, value });
      return value;
    } catch { return null; }
  }
  function write(uid, key, value) {
    mem.set(key, { at: Date.now(), value });
    try {
      const d = userDir(uid);
      fs.mkdirSync(d, { recursive: true });
      const tmp = path.join(d, `.${key}.${process.pid}.${Date.now()}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(value));
      fs.renameSync(tmp, path.join(d, `${key}.json`));
      const files = fs.readdirSync(d).filter((f) => f.endsWith('.json'));
      if (files.length > MAX_PER_USER) {
        const old = files.map((f) => ({ f, t: fs.statSync(path.join(d, f)).mtimeMs })).sort((a, b) => a.t - b.t).slice(0, files.length - MAX_PER_USER);
        for (const o of old) fs.rmSync(path.join(d, o.f), { force: true });
      }
    } catch { /* memory copy still serves this process */ }
  }
  // get-or-make: one call for concurrent misses of the same key; a failure is not cached.
  async function getOrMake(parts, make) {
    const key = keyOf(parts);
    const hit = read(parts.uid, key);
    if (hit) return { value: hit, cached: true };
    if (inflight.has(key)) return { value: await inflight.get(key), cached: true };
    const p = (async () => { const v = await make(); if (v) write(parts.uid, key, v); return v; })().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return { value: await p, cached: false };
  }
  // A cached value that no longer passes the checks is removed (the next getOrMake makes it again).
  function drop(parts) { const key = keyOf(parts); mem.delete(key); try { fs.rmSync(path.join(userDir(parts.uid), `${key}.json`), { force: true }); } catch { /* gone */ } }
  return { getOrMake, keyOf, drop };
}
