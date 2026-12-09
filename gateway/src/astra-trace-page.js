// The owner's view of one Astra trace: the prompt with every sentence clickable (who owns it, who wrote it, from
// what), the light chain (portrait sources → light department → director → colourist), every pass and model call,
// and the clips made from it. Plain HTML; the data comes from /dz/api/astra/traces/:id.
import { esc } from './pages.js';

export function tracePage(id) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Astra trace ${esc(id)}</title>
<style>
:root{--bg:#030303;--panel:#0d0d0f;--line:rgba(255,255,255,.09);--text:#f4f4f5;--muted:rgba(255,255,255,.55)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 Inter,system-ui,sans-serif}
.wrap{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(320px,.75fr);gap:16px;padding:16px;max-width:1500px;margin:0 auto}
@media(max-width:900px){.wrap{grid-template-columns:1fr}}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px}
h1{font-size:20px;margin:0 0 6px}h2{font-size:15px;margin:0 0 10px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.muted{color:var(--muted)}.mono{font-family:ui-monospace,Menlo,monospace;font-size:12.5px}
.prompt{white-space:pre-wrap;font-size:15.5px;line-height:1.8}
.s{border-radius:4px;padding:1px 2px;cursor:pointer;border-bottom:2px solid transparent}
.s:hover,.s.on{outline:1px solid rgba(255,255,255,.5)}
.o-code{background:rgba(96,165,250,.16);border-color:#60a5fa}.o-author{background:rgba(74,222,128,.14);border-color:#4ade80}
.o-C1{background:rgba(251,191,36,.16);border-color:#fbbf24}.o-C4{background:rgba(244,114,182,.15);border-color:#f472b6}
.o-C3{background:rgba(45,212,191,.14);border-color:#2dd4bf}.o-B{background:rgba(167,139,250,.16);border-color:#a78bfa}
.o-D{background:rgba(148,163,184,.14);border-color:#94a3b8}.o-own{background:rgba(248,113,113,.16);border-color:#f87171}
.legend span{display:inline-block;margin:0 10px 6px 0;padding:1px 8px;border-radius:4px;border-bottom:2px solid}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{border-bottom:1px solid var(--line);padding:5px 6px;text-align:left;vertical-align:top}
th{color:var(--muted);font-weight:600}.bad{color:#f87171}.ok{color:#4ade80}.pill{display:inline-block;padding:0 7px;border-radius:9px;background:rgba(255,255,255,.08);font-size:12px}
details summary{cursor:pointer;color:var(--muted)}pre{white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;background:#000;padding:10px;border-radius:8px}
</style></head><body>
<div class="wrap"><div>
<div class="card"><h1>Astra trace</h1><div class="muted mono" id="meta">Loading…</div></div>
<div class="card"><h2>Prompt — click a sentence</h2>
<div class="legend mono"><span class="o-code">code rule</span><span class="o-author">author</span><span class="o-B">director</span><span class="o-C1">light</span><span class="o-C3">atmosphere</span><span class="o-C4">colour</span><span class="o-D">resolver</span><span class="o-own">writer's own words</span></div>
<div class="prompt" id="prompt"></div></div>
<div class="card"><h2>Light chain</h2><div id="light"></div></div>
<div class="card"><h2>Passes and model calls</h2><div id="passes"></div></div>
</div><div>
<div class="card" style="position:sticky;top:16px"><h2>Sentence</h2><div id="side" class="muted">Choose a sentence.</div></div>
<div class="card"><h2>Clips</h2><div id="clips" class="muted">None yet.</div></div>
</div></div>
<script>
const id = ${JSON.stringify(String(id)).replace(/</g, '\\u003c')};
const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cls = (o) => /^code:/.test(o) ? 'o-code' : o === 'author' ? 'o-author' : /^(B|C1|C3|C4)$/.test(o) ? 'o-' + o : /^D/.test(o) ? 'o-D' : 'o-own';
const pass = (t, name) => (t.passes || []).find((p) => p.pass === name)?.output || null;
fetch('/dz/api/astra/traces/' + encodeURIComponent(id), { credentials: 'same-origin' }).then((r) => r.ok ? r.json() : Promise.reject(r.status)).then((t) => {
  const d = t.departments || {};
  document.getElementById('meta').innerHTML = e(t.runId) + ' · <b class="' + (t.status === 'resolved' ? 'ok' : 'bad') + '">' + e(t.status) + '</b> · ' + new Date(t.createdAt).toLocaleString() +
    '<br>' + Object.entries(d).map(([k, v]) => k + ': <span class="' + (v.state === 'ok' ? 'ok' : 'bad') + '">' + e(v.state) + '</span>').join(' · ') +
    (t.failure ? '<br><span class="bad">' + e(t.failure.message) + '</span>' : '') +
    (t.coverage ? '<br>' + t.coverage.linked + ' of ' + t.coverage.sentences + ' sentences traced to a field (' + (t.coverage.firm ?? t.coverage.linked) + ' firm, ' + (t.coverage.candidates ?? 0) + ' only candidates); ' + t.coverage.writerOwn + ' are the writer\\'s own words. Found by matching words, not yet the writer\\'s own map.' : '');
  const text = t.prompt?.reviewed || '';
  const portrait = pass(t, 'P1:output'); const c1 = pass(t, 'D:output')?.c1Final || pass(t, 'C1:output'); const B = pass(t, 'B:output'); const C4 = pass(t, 'C4:output'); const D = pass(t, 'D:output');
  const srcById = new Map((portrait?.sources || []).map((s) => [s.id, s]));
  let html = ''; let at = 0;
  (t.sentences || []).forEach((s, i) => { html += e(text.slice(at, s.span.start)); const o = s.method === 'writer-own' ? 'own' : (s.sources[0]?.owner || 'own'); html += '<span class="s ' + cls(o) + '" data-i="' + i + '">' + e(text.slice(s.span.start, s.span.end)) + '</span>'; at = s.span.end; });
  html += e(text.slice(at));
  document.getElementById('prompt').innerHTML = html || '<span class="muted">No prompt (the run did not resolve).</span>';
  const field = (path) => { try { return path.replace(/^writerView/, '').split(/\\.|\\[|\\]/).filter(Boolean).reduce((o, k) => o?.[k], D?.writerView); } catch { return null; } };
  document.getElementById('prompt').addEventListener('click', (ev) => {
    const el = ev.target.closest('.s'); if (!el) return;
    document.querySelectorAll('.s.on').forEach((x) => x.classList.remove('on')); el.classList.add('on');
    const s = t.sentences[Number(el.dataset.i)];
    let h = '<div class="mono">' + e(s.id) + ' · ' + e(s.method) + (s.authoritative === false && s.method !== 'writer-own' ? ' (candidate only)' : '') + ' · rendered by ' + e(s.renderedBy) + '</div><p>' + e(s.text) + '</p>';
    if (!s.sources.length) h += '<p class="bad">No field of the writer view matches: these are the writer\\'s own words.</p>';
    for (const src of s.sources) {
      h += '<div class="card" style="margin:8px 0;padding:10px"><b>' + e(src.owner) + '</b> <span class="pill">' + e(src.score) + '</span><div class="muted">' + e(src.rule) + '</div><div class="mono">' + e(src.path) + '</div>';
      const f = field(src.path); if (typeof f === 'string') h += '<div>“' + e(f) + '”</div>';
      if (src.detail) {
        h += '<pre>' + e(JSON.stringify(src.detail, null, 1)) + '</pre>';
        const ps = srcById.get(src.detail.emitterId) || srcById.get(src.detail.motivationEmitterId);
        if (ps) h += '<div class="muted">Portrait source:</div><pre>' + e(JSON.stringify({ id: ps.id, kind: ps.kind, state: ps.state, stateAuthority: ps.stateAuthority, hardness: ps.hardness, size: ps.size, colour: ps.colour, seenIn: ps.seenIn, authorQuote: ps.authorQuote, cut: ps.cut || null }, null, 1)) + '</pre>';
      }
      h += '</div>';
    }
    document.getElementById('side').innerHTML = h;
  });
  // Light chain: portrait sources, light contributions, director parameters, colourist.
  let L = '<table><tr><th>Portrait source</th><th>state</th><th>hardness</th><th>size</th><th>evidence</th><th>cut</th></tr>';
  for (const s of portrait?.sources || []) L += '<tr><td>' + e(s.kind) + ' <span class="muted mono">' + e(s.id) + '</span></td><td>' + e(s.state) + '</td><td>' + e(s.hardness) + '</td><td>' + e(s.size) + '</td><td>' + e(s.stateAuthority) + '</td><td>' + e(s.cut || '') + '</td></tr>';
  L += '</table><br><table><tr><th>Light contribution</th><th>role</th><th>hardness</th><th>strength</th><th>from</th><th>results</th></tr>';
  for (const c of c1?.contributions || []) L += '<tr><td>' + e(c.id) + ' ' + e(c.kind) + '</td><td>' + e(c.role) + '</td><td>' + e(c.hardness) + '</td><td>' + e(c.relativeStrength) + '</td><td>' + e((srcById.get(c.emitterId) || {}).kind || c.emitterId || (c.motivationEmitterId ? 'added, motivated by ' + ((srcById.get(c.motivationEmitterId) || {}).kind || '') : '')) + '</td><td>' + e((c.targetResults || []).map((r) => r.effect).join(' / ')) + '</td></tr>';
  L += '</table><br><table><tr><th>Director parameter</th><th>value</th><th>authority</th><th>from style</th></tr>';
  for (const [k, v] of Object.entries(B?.director?.styleParameters || {})) L += '<tr><td>' + e(k) + '</td><td>' + e(v?.value) + '</td><td>' + e(v?.authority) + '</td><td>' + e(v?.sourceStyle) + '</td></tr>';
  L += '</table>';
  if (C4) L += '<br><table><tr><th>Colourist</th><th></th></tr>' + ['palette', 'curve', 'blacks', 'highlights', 'skin', 'finish'].map((k) => '<tr><td>' + k + '</td><td>' + e(Array.isArray(C4[k]) ? C4[k].join(', ') : C4[k] ?? (k === 'palette' ? (D?.writerView?.colour?.palette || []).join(', ') : '')) + '</td></tr>').join('') + '</table>';
  document.getElementById('light').innerHTML = L;
  let P = '<table><tr><th>pass</th><th>call</th><th>status</th><th>ms</th><th>note</th></tr>';
  for (const p of t.passes || []) P += '<tr><td>' + e(p.pass) + '</td><td>' + e(p.call || '') + '</td><td class="' + (/ok/.test(p.status) ? 'ok' : 'bad') + '">' + e(p.status) + '</td><td>' + e(p.ms ?? '') + '</td><td>' + e(p.error || p.reason || '') + (p.output ? ' <details><summary>output</summary><pre>' + e(JSON.stringify(p.output, null, 1)) + '</pre></details>' : '') + '</td></tr>';
  document.getElementById('passes').innerHTML = P + '</table>';
  const links = t.links || [];
  if (links.length) document.getElementById('clips').innerHTML = links.map((l) => '<div class="mono">' + e(l.generationId) + '</div>' + (l.sendAdded.length ? '<div class="muted">Added at send time (look): ' + l.sendAdded.map((x) => '“' + e(x.text) + '”').join(' ') + '</div>' : '') + (l.edits && l.edits.edited ? '<div class="bad">The sent prompt differs from the reviewed one. Removed or changed: ' + l.edits.removed.map((x) => '“' + e(x.text) + '”').join(' ') + (l.edits.added.length ? ' · added: ' + l.edits.added.map((x) => '“' + e(x) + '”').join(' ') : '') + '</div>' : '')).join('<br>');
}).catch((code) => { document.getElementById('meta').textContent = code === 404 ? 'No such trace.' : 'Could not load the trace (' + code + ').'; });
</script></body></html>`;
}
