// Meaning search for the Seedance knowledge base (Denis 12.12: "cover the weak spots" — keyword search missed records that
// say the same thing in other words). A small sentence-embedding model (all-MiniLM-L6-v2, quantised ONNX, 384 dims) runs
// on the CPU through onnxruntime-web (WebAssembly: works on Alpine, no native binaries). Record vectors are computed at
// build time (scripts/embed-seedance-kb.mjs → kb-emb.bin); at run time only the query is embedded (~50 ms).
// The model files are fetched once into DATA_DIR/models and cached; without them the search stays keyword-only.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

export const EMB_MODEL = 'Xenova/all-MiniLM-L6-v2';
const FILES = { model: 'onnx/model_quantized.onnx', vocab: 'vocab.txt' };
// Pinned files (Codex x251): the vectors in kb-emb.bin are only valid with exactly these bytes.
export const EMB_SHA256 = { model: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1', vocab: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3' };
const HF = (f) => `https://huggingface.co/${EMB_MODEL}/resolve/main/${f}`;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// BERT uncased WordPiece, the same as the model's tokenizer.json (BertNormalizer lowercase, BertPreTokenizer, ## pieces).
export function makeTokenizer(vocabText) {
  const vocab = new Map(vocabText.split('\n').map((t, i) => [t.replace(/\r$/, ''), i]));
  const id = (t) => vocab.get(t);
  const UNK = id('[UNK]'); const CLS = id('[CLS]'); const SEP = id('[SEP]');
  // BERT BasicTokenizer: ASCII punctuation plus Unicode category P (not symbols); the full CJK ideograph ranges.
  const isPunct = (ch) => /[!-/:-@[-`{-~]/.test(ch) || /\p{P}/u.test(ch);
  const isCjk = (cp) => (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x20000 && cp <= 0x2a6df) || (cp >= 0x2a700 && cp <= 0x2b73f) || (cp >= 0x2b740 && cp <= 0x2b81f) || (cp >= 0x2b820 && cp <= 0x2ceaf) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x2f800 && cp <= 0x2fa1f);
  function basic(text) {
    let s = '';
    // BertNormalizer: clean, CJK spacing, lowercase, strip accents (strip_accents follows lowercase).
    let pre = '';
    for (const ch of String(text)) { const cp = ch.codePointAt(0); pre += isCjk(cp) ? ` ${ch} ` : ch; }
    for (const ch of pre.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')) {
      const cp = ch.codePointAt(0);
      if (cp === 0 || cp === 0xfffd || (/\p{Cc}/u.test(ch) && !/[\t\n\r]/.test(ch))) continue;
      s += /\s/.test(ch) ? ' ' : ch;
    }
    const out = [];
    for (const w of s.split(' ').filter(Boolean)) { let cur = ''; for (const ch of w) { if (isPunct(ch)) { if (cur) out.push(cur); out.push(ch); cur = ''; } else cur += ch; } if (cur) out.push(cur); }
    return out;
  }
  function wordpiece(word) {
    if ([...word].length > 100) return [UNK];
    const pieces = []; let start = 0; const chars = [...word];
    while (start < chars.length) {
      let end = chars.length; let cur = null;
      while (start < end) { const sub = (start > 0 ? '##' : '') + chars.slice(start, end).join(''); if (vocab.has(sub)) { cur = id(sub); break; } end -= 1; }
      if (cur == null) return [UNK];
      pieces.push(cur); start = end;
    }
    return pieces;
  }
  return (text, maxLen = 128) => { const ids = [CLS]; for (const w of basic(text)) { for (const p of wordpiece(w)) { if (ids.length >= maxLen - 1) break; ids.push(p); } } ids.push(SEP); return ids; };
}

export async function createEmbedder({ dir, fetchImpl = globalThis.fetch, threads = 1 } = {}) {
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = threads;
  fs.mkdirSync(dir, { recursive: true });
  const local = {};
  for (const [k, f] of Object.entries(FILES)) {
    const p = path.join(dir, path.basename(f));
    const good = () => fs.existsSync(p) && sha256(fs.readFileSync(p)) === EMB_SHA256[k];
    if (!good()) { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 60000); try { const r = await fetchImpl(HF(f), { signal: ac.signal }); if (!r.ok) throw new Error(`embedding model download ${f}: ${r.status}`); const b = Buffer.from(await r.arrayBuffer()); if (sha256(b) !== EMB_SHA256[k]) throw new Error(`embedding model ${f}: checksum differs`); fs.writeFileSync(`${p}.part`, b); fs.renameSync(`${p}.part`, p); } finally { clearTimeout(t); } }
    local[k] = p;
  }
  const tokenize = makeTokenizer(fs.readFileSync(local.vocab, 'utf8'));
  const sess = await ort.InferenceSession.create(fs.readFileSync(local.model));
  async function embed(texts) {
    const seqs = texts.map((t) => tokenize(t));
    const L = Math.max(...seqs.map((s) => s.length)); const B = seqs.length;
    const ids = new BigInt64Array(B * L); const mask = new BigInt64Array(B * L); const types = new BigInt64Array(B * L);
    seqs.forEach((s, b) => s.forEach((t, l) => { ids[b * L + l] = BigInt(t); mask[b * L + l] = 1n; }));
    const feeds = {};
    for (const n of sess.inputNames) feeds[n] = new ort.Tensor('int64', n === 'input_ids' ? ids : n === 'attention_mask' ? mask : types, [B, L]);
    const h = (await sess.run(feeds)).last_hidden_state; const D = h.dims[2];
    return seqs.map((s, b) => { const v = new Float32Array(D); for (let l = 0; l < s.length; l++) for (let d = 0; d < D; d++) v[d] += h.data[(b * L + l) * D + d]; let n = 0; for (let d = 0; d < D; d++) { v[d] /= s.length; n += v[d] * v[d]; } n = Math.sqrt(n) || 1; for (let d = 0; d < D; d++) v[d] /= n; return v; });
  }
  return { embed, dims: 384 };
}

// Record vectors: int8 with one scale per vector (≈ 4 MB for 10k records).
export function packVectors(vecs) {
  const D = vecs[0]?.length || 384; const buf = Buffer.alloc(vecs.length * (D + 4));
  vecs.forEach((v, i) => { let m = 0; for (const x of v) m = Math.max(m, Math.abs(x)); const sc = m / 127 || 1; const o = i * (D + 4); buf.writeFloatLE(sc, o); for (let d = 0; d < D; d++) buf.writeInt8(Math.round(v[d] / sc), o + 4 + d); });
  return buf;
}
export function unpackVectors(buf, D = 384) {
  const n = Math.floor(buf.length / (D + 4)); const sc = new Float32Array(n); const q = new Int8Array(buf.buffer, buf.byteOffset, buf.length);
  const inv = new Float32Array(n);
  for (let i = 0; i < n; i++) { sc[i] = buf.readFloatLE(i * (D + 4)); const o = i * (D + 4) + 4; let ss = 0; for (let d = 0; d < D; d++) ss += q[o + d] * q[o + d]; inv[i] = ss ? 1 / Math.sqrt(ss) : 0; }
  // True cosine against the de-quantised record vector (Codex x251).
  return { n, D, cos: (qv, i) => { const o = i * (D + 4) + 4; let s = 0; for (let d = 0; d < D; d++) s += qv[d] * q[o + d]; return s * inv[i]; } };
}

// The gateway's one embedder (Codex x251): warmed at start; while it is not ready a query gets null at once (keyword
// search only), never a wait; a failed start waits 10 minutes before the next try.
let SHARED = null; let READY = null; let FAILED_AT = 0;
const DEFAULT_DIR = () => path.join(process.env.DATA_DIR || '/data', 'models', 'all-MiniLM-L6-v2');
export function warmEmbedder({ dir = DEFAULT_DIR(), log = null } = {}) {
  if (SHARED || Date.now() - FAILED_AT < 600000) return SHARED;
  SHARED = createEmbedder({ dir }).then((e) => { READY = e; return e; }, (e) => { FAILED_AT = Date.now(); SHARED = null; log?.warn?.(`kb embedder: ${e.message}`); return null; });
  return SHARED;
}
// Several fields embedded separately (one 128-token vector cannot hold author text, director and departments together).
export async function queryVectors(texts, { ms = 1500 } = {}) {
  if (!READY) { warmEmbedder(); return null; }
  const parts = texts.map((t) => String(t || '').trim()).filter((t) => t.length > 3).slice(0, 6);
  if (!parts.length) return null;
  let timer; const to = new Promise((res) => { timer = setTimeout(() => res(null), ms); });
  try { return await Promise.race([READY.embed(parts), to]); } catch { return null; } finally { clearTimeout(timer); }
}
