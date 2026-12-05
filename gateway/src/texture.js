// Texture filter (handoff 17, §6): film and video texture added on this server after
// a video is made — grain, halation, vignette, softness, gate weave, flicker, dust and
// scratches, chroma bleed, tape noise. Video models smooth grain away and turn drawn dust
// into real objects, so the texture never comes from the prompt.
//
// Profiles follow how the real formats behave (docs/research/server-look/01-real-characteristics.md,
// 02-profile-spec.md):
// - Film grain is not pixel noise: clumps whose size follows the frame size (Super 8 ≈ 4×, 16 mm ≈ 2×
//   the 35 mm grain at the same screen size), strongest in the mid-tones, new every frame, mostly
//   brightness with a little colour. A night (tungsten, fast) stock is grainier than a daylight one.
// - Halation is red-orange (the red layer is exposed by light bounced off the film base), tight and only
//   around the brightest points on camera negative. The Diffusion / Halation filter's glow and the vintage
//   lenses' glow come from the prompt (the model draws them well), never doubled here (5.12).
// - One vignette, only here (never in the prompt): the strongest of the camera's and the lens's. Anamorphic
//   lenses add a thin horizontal streak from the brightest points only.
// - Video (DV, VHS) has tape and sensor noise instead of grain and no halation.
// - Digital cameras (Modern, Phone): optional sensor noise, per pixel, mostly in the shadows (off by default).
//
// The clean original is always kept; the filtered copy is made from it. Strength 0–100 (default 60)
// scales every effect: 60 is the tuned profile. Audio is copied unchanged.

import { spawn } from 'node:child_process';

export const TEXTURE_PRESETS = ['35mm', '16mm', '8mm', 'dv', 'vhs', 'noise'];
// Digital sensor noise (Modern, Phone): off unless the user turns it on (5.12) — a clean digital picture is the default.
export const TEXTURE_OFF_BY_DEFAULT = ['noise'];
export const TEXTURE_DEFAULT = 60;
// Look parts that change the server pass (look.js textureModsOf): lens and the light's stock.
export const TEXTURE_LENSES = ['anamorphic', 'vintage-anamorphic', 'vintage-prime'];

const r2 = (x) => Math.round(x * 100) / 100;
const even = (x) => Math.max(2, Math.round(x / 2) * 2);

// Film formats. grain: luma grain amplitude (8-bit levels, σ, at mid-grey, strength 60);
// size: grain clump size in pixels on a 720-line picture (frame size relative to Super 35).
const FILM = {
  '35mm': { grain: 6.5, size: 1.0 },
  '16mm': { grain: 7.5, size: 1.6 },
  '8mm': { grain: 7, size: 2.3 },
};
// Night / tungsten scenes are shot on fast stock (500T): coarser; daylight scenes on 50D/250D: finer.
const STOCK = { day: 0.8, night: 1.15 };

// Effects that move with time use the frame number n (expressions are evaluated per frame).
// "Random" weave: two sines of unrelated speeds, steady enough to read as a film gate.
const weave = (px, w, h) => (px < 0.5 ? [] : [
  `crop=w=${w - 2 * Math.ceil(px)}:h=${h - 2 * Math.ceil(px)}:x='${Math.ceil(px)}+${r2(px)}*sin(n*1.7)*cos(n*0.23)':y='${Math.ceil(px)}+${r2(px * 0.6)}*sin(n*1.3+1)'`,
  `scale=${w}:${h}:flags=bicubic`,
]);
// Soft: down to a share of the size and back (a lower-resolution film or tape).
const soften = (share, w, h) => (share >= 0.98 ? [] : [`scale=${even(w * share)}:${even(h * share)}:flags=area`, `scale=${w}:${h}:flags=bicubic`]);

// A random number 0–1 for each pixel and frame (a shader-style hash). geq's random() walks one sequence across
// the pixels, which on these small frames repeats as a visible grid of specks.
const HASH = 'abs(mod(sin(X*12.9898+Y*78.233+N*37.719)*43758.5453,1))';

// Back to the source rate after 18 fps: NTSC rates exactly (videoInfo rounds 24000/1001 to 23.98).
const rational = (fps) => ({ 23.98: '24000/1001', 29.97: '30000/1001', 59.94: '60000/1001' }[Math.round(fps * 100) / 100] || String(fps));

const clean = (mods) => ({
  lens: TEXTURE_LENSES.includes(mods?.lens) ? mods.lens : null,
  stock: STOCK[mods?.stock] ? mods.stock : null,
});

// The numbers a profile uses, for this preset, strength and look parts (also what the tests check).
export function textureProfile(preset, strength, mods) {
  const s = Math.max(0, Math.min(100, Number(strength))) / TEXTURE_DEFAULT; // 1 = the tuned profile
  if (!TEXTURE_PRESETS.includes(preset) || !(s > 0)) return null;
  const m = clean(mods);
  const film = FILM[preset] || null;
  const stock = film && m.stock ? STOCK[m.stock] : 1;
  // Vignette (vignette filter angle): only here, never in the prompt (5.12, Denis): the model draws a projector
  // gate (black rounded sides) at random instead of a lens falloff. One: the strongest of camera and lens.
  // Super 8 near Higgsfield's corners (corner/centre ≈ 0.85 in the matrix), 16 mm gentle.
  const camVig = preset === '8mm' ? 0.55 : preset === '16mm' ? 0.3 : 0;
  const lensVig = preset === 'noise' ? 0 : { anamorphic: 0.32, 'vintage-anamorphic': 0.42, 'vintage-prime': 0.35 }[m.lens] || 0;
  const vig = Math.max(camVig, lensVig);
  // Halation: only on film, the film's own faint halo (35 mm negative keeps it tight: remjet). The Diffusion /
  // Halation filter's glow is the model's (5.12, Denis: its words give the visible red halo; the server one
  // barely showed and doubled it).
  const halation = film ? (preset === '35mm' ? { opacity: 0.22, sigma: 5, threshold: 0.75 } : { opacity: 0.12, sigma: 6, threshold: 0.78 }) : null;
  return {
    s,
    grain: film ? { amp: film.grain * stock, size: film.size * (m.stock === 'night' ? 1.15 : 1) } : null,
    // Digital sensor noise: per pixel (slightly soft after demosaicing), strongest in the shadows, more at night
    // (high ISO), a little colour noise. Not film grain: no clumps, no mid-tone peak.
    noise: preset === 'noise' ? { amp: 3.2 * (m.stock === 'night' ? 1.4 : m.stock === 'day' ? 0.8 : 1) } : null,
    halation,
    // Glow of the filter and of vintage lenses: in the prompt only (their words already ask for it; no double).
    mist: null,
    vignette: vig,
    // Anamorphic: a thin horizontal streak from the brightest points only (blue on modern glass, amber on old).
    // Film only: on a camcorder an anamorphic lens is an adapter (barrel and soft edges in the prompt), no cinema flare.
    streak: film && (m.lens === 'anamorphic' || m.lens === 'vintage-anamorphic') ? { opacity: m.lens === 'anamorphic' ? 0.5 : 0.4, threshold: 0.85, tint: m.lens === 'anamorphic' ? 'blue' : 'amber' } : null,
  };
}

// → { graph, out } for -filter_complex (input [0:v]); null when nothing is applied.
// info: { width, height, fps } of the clean video. mods: { lens, stock } from the look.
export function textureGraph(preset, strength, info, mods = null) {
  const p = textureProfile(preset, strength, mods);
  if (!p || !info?.width || !info?.height) return null;
  const { s } = p;
  const w = even(info.width);
  const h = even(info.height);
  const fps = Number(info.fps) > 0 ? Number(info.fps) : 24;
  const k = Math.min(w, h) / 720; // pixel effects scale with the picture (tuned at 720p)
  const chains = [];
  let n = 0;
  const label = () => `t${n++}`;

  // Light effects first (in the lens and the emulsion), mixed in RGB: in YUV a screen blend tints everything.
  let cur = label();
  chains.push(`[0:v]scale=${w}:${h},format=gbrp[${cur}]`);
  const glow = (src, { threshold, sigma, sigmaV = null, mixer, opacity }) => {
    const [a, b, g, o] = [label(), label(), label(), label()];
    chains.push(`[${src}]split[${a}][${b}]`);
    chains.push(`[${b}]curves=all='0/0 ${r2(threshold)}/0 1/1',gblur=sigma=${r2(sigma * k)}${sigmaV != null ? `:sigmaV=${r2(sigmaV * k)}` : ''},colorchannelmixer=${mixer}[${g}]`);
    chains.push(`[${a}][${g}]blend=all_mode=screen:all_opacity=${r2(Math.min(0.9, opacity * s))}[${o}]`);
    return o;
  };
  if (p.halation) {
    // Red-orange from the brightness of the light: the halo exists only around lights and highlights.
    cur = glow(cur, { ...p.halation, mixer: 'rr=0.55:rg=0.35:rb=0.1:gr=0.13:gg=0.09:gb=0.03:br=0:bg=0:bb=0' });
  }
  if (p.mist) {
    cur = glow(cur, { ...p.mist, mixer: 'rr=0.4:rg=0.4:rb=0.2:gr=0.36:gg=0.38:gb=0.18:br=0.3:bg=0.32:bb=0.18' });
  }
  if (p.streak) {
    // Only small bright points streak (bulbs, spots): a large bright area (a window, a lantern) would smear a band
    // across the frame. Small points = the bright parts minus their opening (erode, then dilate back): what is
    // narrower than about 24 px on a 720-line picture survives. The point mask is found on a 360-line copy (the
    // opening costs a pass per pixel step, so a 4K frame would take dozens of full passes), then scaled back.
    // The blur spreads a point over a long thin line; the tint gains it back up so the streak reads.
    const mh = Math.min(h, 360);
    const mw = even(w * (mh / h));
    const it = Math.max(2, Math.round(11 * (mh / 720)));
    const t = Math.round(p.streak.threshold * 255);
    const [a, b, t1, t2, op, st, o] = [label(), label(), label(), label(), label(), label(), label()];
    const [tr, tg, tb] = p.streak.tint === 'blue' ? [0.5, 1.1, 2.6] : [2.4, 1.5, 0.4];
    chains.push(`[${cur}]split[${a}][${b}]`);
    chains.push(`[${b}]format=gray,scale=${mw}:${mh}:flags=area,lut=y='if(gte(val,${t}),(val-${t})*255/${255 - t},0)',split[${t1}][${t2}]`);
    chains.push(`[${t2}]${Array(it).fill('erosion').join(',')},${Array(it).fill('dilation').join(',')}[${op}]`);
    chains.push(`[${t1}][${op}]blend=all_mode=subtract,scale=${w}:${h}:flags=bilinear,gblur=sigma=${r2(45 * k)}:sigmaV=${r2(0.7 * k)},format=gbrp,lutrgb=r='min(255,val*${tr})':g='min(255,val*${tg})':b='min(255,val*${tb})'[${st}]`);
    chains.push(`[${a}][${st}]blend=all_mode=screen:all_opacity=${r2(Math.min(0.9, p.streak.opacity * s))}[${o}]`);
    cur = o;
  }
  const main = [];
  if (p.mist?.lift) main.push(`curves=all='0/${r2(Math.min(0.06, p.mist.lift * s))} 1/1'`);
  main.push('format=yuv420p');

  // Camera / format.
  if (preset === '16mm') {
    main.push(...soften(1 - 0.22 * Math.min(s, 1.6), w, h), `curves=all='0/${r2(Math.min(0.15, 0.05 * s))} 1/1'`);
  } else if (preset === '8mm') {
    main.push('fps=18', ...soften(1 - 0.42 * Math.min(s, 1.5), w, h));
  } else if (preset === 'dv') {
    // Standard-definition softness, 4:1:1 chroma, highlights clipped flat, sharpening halos, video noise.
    const sd = Math.min(1, Math.min(720 / w, 480 / h));
    const share = 1 - (1 - sd) * Math.min(1, s);
    main.push(...(share < 0.98 ? [`scale=${even(w * share)}:${even(h * share)}:flags=area`, 'format=yuv411p', 'format=yuv420p', `scale=${w}:${h}:flags=bicubic`] : ['format=yuv411p', 'format=yuv420p']),
      `curves=all='0/0 ${r2(0.86 - 0.04 * Math.min(s, 1.5))}/0.95 0.93/1 1/1'`,
      `unsharp=5:5:${r2(1.6 * Math.min(s, 1.6))}:5:5:0`,
      `noise=c0s=${r2(7 * s)}:c0f=t:c1s=${r2(3 * s)}:c1f=t:c2s=${r2(3 * s)}:c2f=t`);
  } else if (preset === 'vhs') {
    // ≈240 lines of brightness, colour far softer and late (bleeds right), edge ringing, tape noise, faint lines.
    const lines = even(Math.max(240, w * (1 - (1 - 330 / 1280) * Math.min(s, 1.3))));
    main.push(`scale=${lines}:${h}:flags=area`, `unsharp=3:3:${r2(0.9 * Math.min(s, 1.5))}:3:3:0`, 'format=yuv410p', 'format=yuv420p', `scale=${w}:${h}:flags=bicubic`,
      `chromashift=cbh=${Math.round(4 * s * k)}:crh=${Math.round(4 * s * k)}`,
      `noise=c0s=${r2(11 * s)}:c0f=t:c1s=${r2(5 * s)}:c1f=t:c2s=${r2(5 * s)}:c2f=t`,
      `drawgrid=w=iw:h=${Math.max(2, Math.round(3 * k))}:t=1:c=black@${r2(Math.min(0.3, 0.08 * s))}`);
  }
  if (p.vignette > 0) main.push(`vignette=angle=${r2(Math.min(1.1, p.vignette * Math.min(s, 1.5)))}`);
  const pic = label();
  chains.push(`[${cur}]${main.join(',')}[${pic}]`);
  cur = pic;

  // Film grain: noise made at the clump size and scaled up (round clumps, not pixels), added to brightness
  // through a 2-D table — strongest in the mid-tones, weaker in deep shadows and highlights.
  if (p.grain) {
    // Grain is a property of the film, so its size is a share of the frame. On a small picture (35 mm at 480p)
    // a clump is smaller than a pixel: one pixel then averages several clumps, so the grain gets weaker, not
    // bigger (σ falls with the clump-to-pixel ratio) — otherwise 480p shows pixel-sized "coarse" grain.
    const raw = p.grain.size * k;
    const size = Math.max(1, raw);
    const fade = Math.min(1, raw);
    const gw = even(w / size);
    const gh = even(h / size);
    const rate = preset === '8mm' ? 18 : fps;
    // Scaling up averages the noise down by about the clump size; make it back up so the strength holds.
    const amp = r2(p.grain.amp * s * Math.min(3, Math.sqrt(size)) * 1.35 * fade);
    const [gn, g] = [label(), label()];
    // Colour grain (dye clouds): its own noise at the same clump size and timing, far weaker than the brightness grain.
    const chroma = Math.round(Math.min(40, amp * 0.5));
    chains.push(`color=c=0x808080:s=${gw}x${gh}:r=${rate},format=yuv420p,noise=c0s=${Math.min(100, Math.round(amp * 1.7))}:c0f=t:c1s=${chroma}:c1f=t:c2s=${chroma}:c2f=t,scale=${w}:${h}:flags=bicubic${size < 1.3 ? `,gblur=sigma=${r2(0.45 * k)}` : ''}[${gn}]`);
    // x: the picture, y: the grain (brightness mean 126, colour 128). T: the picture's brightness 0–1 on a TV-range scale.
    const T = 'clip((x-16)/219,0,1)';
    chains.push(`[${cur}][${gn}]lut2=c0='clip(x+(y-126)*0.6*(0.3+2.8*${T}*(1-${T})),0,255)':c1='clip(x+(y-128)*0.25,0,255)':c2='clip(x+(y-128)*0.25,0,255)':shortest=1[${g}]`);
    cur = g;
  }

  if (p.noise) {
    // Sensor noise is per pixel of the sensor: a smaller picture averages several sensor pixels into one, so its
    // noise is weaker (σ in proportion to the picture size; tuned at 720 lines), never coarser.
    const amp = r2(p.noise.amp * s * Math.max(0.5, Math.min(1.5, k)));
    const [nn, g] = [label(), label()];
    const chroma = Math.round(Math.min(30, amp * 1.6));
    chains.push(`color=c=0x808080:s=${w}x${h}:r=${fps},format=yuv420p,noise=c0s=${Math.min(100, Math.round(amp * 1.7))}:c0f=t:c1s=${chroma}:c1f=t:c2s=${chroma}:c2f=t,gblur=sigma=${r2(0.4 * k)}[${nn}]`);
    // Shadows carry the noise (a sensor's read noise shows where the signal is low), highlights nearly clean.
    const T = 'clip((x-16)/219,0,1)';
    chains.push(`[${cur}][${nn}]lut2=c0='clip(x+(y-126)*(0.25+1.6*(1-${T})*(1-${T})),0,255)':c1='clip(x+(y-128)*0.5,0,255)':c2='clip(x+(y-128)*0.5,0,255)':shortest=1[${g}]`);
    cur = g;
  }

  if (preset === '8mm') {
    // Flicker, gate weave, then moving dust and scratches (made here, new every frame — never in the picture model).
    const pw = label();
    chains.push(`[${cur}]eq=brightness='${r2(0.03 * s)}*(random(1)*2-1)':eval=frame,${weave(2 * s * k, w, h).join(',') || 'null'}[${pw}]`);
    const dw = even(w / 6);
    const dh = even(h / 6);
    chains.push(`color=c=black:s=${dw}x${dh}:r=18,format=gray,geq=lum='if(lt(${HASH},${(0.0005 * s).toFixed(5)}),255,0)',scale=${w}:${h}:flags=bilinear,gblur=sigma=${r2(1.1 * k)}[dust]`);
    chains.push(`color=c=black:s=${w}x1:r=18,format=gray,geq=lum='if(lt(${HASH},${(0.0009 * s).toFixed(5)}),${Math.round(Math.min(255, 120 * s))},0)',scale=${w}:${h}:flags=neighbor,gblur=sigma=0.7[scr]`);
    chains.push('[dust][scr]blend=all_mode=lighten:shortest=1,format=yuv420p[dirt]');
    // Brightness only: the colour planes keep the picture (opacity 0 there).
    chains.push(`[${pw}][dirt]blend=all_mode=screen:shortest=1:c0_opacity=${r2(Math.min(1, 0.85 * s))}:c1_opacity=0:c2_opacity=0,fps=${rational(fps)}[out]`);
    return { graph: chains.join(';'), out: '[out]' };
  }
  if (preset === '16mm') {
    const o = label();
    chains.push(`[${cur}]${weave(1 * s * k, w, h).join(',') || 'null'}[${o}]`);
    cur = o;
  }
  if (preset === 'vhs') {
    // A tracking band now and then, rare dropouts (short white streaks), head-switching noise at the bottom.
    const band = even(h / 14);
    const strip = even(Math.max(6, 7 * k));
    chains.push(`color=c=gray:s=${w}x${band}:r=${fps},noise=c0s=90:c0f=t+u:c1s=30:c1f=t,format=yuva420p,colorchannelmixer=aa=${r2(Math.min(0.9, 0.45 * s))}[band]`);
    chains.push(`color=c=black:s=${w}x${strip}:r=${fps},noise=c0s=100:c0f=t+u:c1s=40:c1f=t,format=yuva420p,colorchannelmixer=aa=${r2(Math.min(1, 0.8 * s))}[head]`);
    chains.push(`color=c=black:s=${even(w / 48)}x${even(h / 2)}:r=${fps},format=gray,geq=lum='if(lt(${HASH},${(0.0008 * s).toFixed(5)}),230,0)',scale=${w}:${h}:flags=neighbor,gblur=sigma=0.8,format=yuv420p[drop]`);
    chains.push(`[${cur}][drop]blend=all_mode=lighten:shortest=1:c1_opacity=0:c2_opacity=0[pd]`);
    chains.push(`[pd][band]overlay=x=0:y='mod(t*${Math.round(h / 3)},${h})':eval=frame:shortest=1:enable='lt(mod(t,4.7),0.45)'[pb]`);
    chains.push(`[pb][head]overlay=x=0:y=${h - strip}:shortest=1[out]`);
    return { graph: chains.join(';'), out: '[out]' };
  }
  chains.push(`[${cur}]null[out]`);
  return { graph: chains.join(';'), out: '[out]' };
}

function run(bin, args, { timeoutMs = 10 * 60_000, nice = 10 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn('nice', ['-n', String(nice), bin, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stderr.on('data', (c) => { if (err.length < 4000) err += c; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(err.trim().slice(-400) || `${bin} exit ${code}`)); });
  });
}

// clean → dst with the profile at this strength. info: { width, height, fps }; mods: { lens, stock }.
export async function applyTexture(clean, dst, preset, strength, info, { ffmpegPath = 'ffmpeg', mods = null } = {}) {
  const g = textureGraph(preset, strength, info, mods);
  if (!g) throw new Error('Nothing to apply.');
  await run(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-i', clean, '-filter_complex', g.graph, '-map', g.out, '-map', '0:a:0?',
    // Film grain: x264 tuned to keep it (the default smooths fine grain away). With the tuning, CRF 20 looks the
    // same as 18 on grain at about 80% of the size (5 s 480p 8mm: 5.6 vs 6.8 MB).
    '-c:v', 'libx264', '-preset', 'veryfast', ...(FILM[preset] ? ['-tune', 'grain', '-crf', '20'] : ['-crf', '18']), '-pix_fmt', 'yuv420p', '-threads', '4', '-c:a', 'copy', '-movflags', '+faststart', dst]);
}
