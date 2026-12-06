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
export const TEXTURE_LENSES = ['clean', 'anamorphic', 'vintage-anamorphic', 'vintage-prime'];

const r2 = (x) => Math.round(x * 100) / 100;
const even = (x) => Math.max(2, Math.round(x / 2) * 2);

// Film formats (measured against real scans at 720 lines, docs/research/server-look/08 and 10).
// grain: luma grain amplitude (8-bit levels at mid-grey, strength 60); size: grain clump size in pixels on a
// 720-line picture, a share of the frame (clumps grow with the picture, so the look is the same at any size);
// chroma: share of colour grain (tuned so colour/brightness grain in the 8-bit file is ≈1.0 on 35 mm, ≈1.3 on 16 mm,
// ≈1.2 on Super 8, as measured on real scans: the three dye layers grain on their own);
// flicker: frame-to-frame brightness wobble (σ of the frame mean, share of it: real 35 mm ≈ 0.3 %, 16 mm ≈ 0.5 %,
// Super 8 1–2 %); halation: the red ring around
// the brightest points (none on 35 mm negative — its anti-halation layer — strong on 16 mm and Super 8).
const FILM = {
  '35mm': { stock: { day: 0.85, night: 1.25 }, grain: 5.0, size: 1.8, chroma: 0.63, flicker: 0.003, halation: { opacity: 0.12, sigma: 3, threshold: 0.8 } },
  '16mm': { stock: { day: 0.75, night: 1.4 }, grain: 5.2, size: 2.1, chroma: 0.68, flicker: 0.005, halation: { opacity: 0.75, sigma: 3.5, threshold: 0.78 } },
  '8mm': { stock: { day: 0.85, night: 1.7 }, grain: 6.85, size: 2.6, chroma: 0.53, flicker: 0.015, halation: { opacity: 0.55, sigma: 4, threshold: 0.78 } },
};
// stock: night / tungsten scenes are shot on fast stock (200T/500T), daylight scenes on 50D/250D. Measured: Super 8
// 500T/200T reach ×1.7–1.8 of 50D; on 35 mm 500T is only a little grainier than 250D (modern T-grain stock).
// Fast stock also halates more.
const STOCK = { day: 1, night: 1 }; // the light names a stock (look.js); the amounts are per format (FILM.stock)
const STOCK_HALATION = { day: 0.85, night: 1.6 };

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

// Flicker as hue's brightness (eq moves brightness in coarse steps of ~3.6 levels; hue in steps of 1 level ≈ 1 % of
// a mid-grey mean). Below one level: some frames ±1 level, as often as the σ asks; above: an even spread.
const flickerExpr = (sigma) => {
  const lv = sigma * 100;
  if (!(lv > 0.05)) return null;
  if (lv < 0.9) { const pr = Math.min(0.5, lv * lv / 2).toFixed(3); return `hue=b='0.02*(gt(random(1),1-${pr})-lt(random(0),${pr}))'`; }
  return `hue=b='${(lv / 16.4).toFixed(4)}*(random(1)*2-1)'`;
};

const clean = (mods) => ({
  lens: TEXTURE_LENSES.includes(mods?.lens) ? mods.lens : null,
  digital: ['phone', 'arri'].includes(mods?.digital) ? mods.digital : null,
  // The lens pass: f-number and focal length (from the look), the "lens does not cover the frame" and thorium options,
  // and a lens-only pass on a digital camera whose noise is off.
  n: Number(mods?.n) >= 1 && Number(mods?.n) <= 32 ? Number(mods.n) : null,
  focal: Number(mods?.focal) >= 4 && Number(mods?.focal) <= 800 ? Number(mods.focal) : null,
  coverage: mods?.coverage === true,
  thorium: mods?.thorium === true,
  noiseOff: mods?.noiseOff === true,
  stock: STOCK[mods?.stock] ? mods.stock : null,
});

// The numbers a profile uses, for this preset, strength and look parts (also what the tests check).
const PHONE_ALPHA = 0.83;
const ARRI_AMP = 1.75;
const ARRI_CHROMA = 0.65;

// Lens pass (atlas, docs/research/server-look/07 and 10): what real lenses add, by f-number — corner falloff,
// veiling glare (blacks lifted by scattered light), softness that grows toward the edges, barrel on wide anamorphics.
// All of it fades as the lens is stopped down (o: 1 wide open at f/1.4, 0 from f/4). Measured: K35 and Zeiss Supreme
// fall off 0.6–1.0 stop wide open and 0.1–0.2 at T4; vintage primes are 10–30 % softer, Panchro lifts blacks +5/255
// at T2.8, vintage anamorphics up to +70 % veil wide open and ≈0 at T4, wide anamorphics ≈1 stop of falloff even at
// T4 and visible barrel at 28–35 mm only. Not here: glow around lights and bokeh shape (the model's words), colour
// (vintage glass measured no warmer than modern; yellow only as the thorium option).
export function lensProfile(m) {
  const lens = m.lens;
  if (!lens) return null;
  const n = m.n || (lens === 'clean' ? 4 : 2.8);
  const o = Math.max(0, Math.min(1, (4 - n) / (4 - 1.4)));
  const wide = Boolean(m.focal && m.focal <= 35);
  const ana = lens === 'anamorphic' || lens === 'vintage-anamorphic';
  const L = { vig: 0, veil: 0, edge: 0, centre: 0, barrel: 0, coverage: m.coverage, thorium: m.thorium && lens.startsWith('vintage') };
  if (lens === 'clean') L.vig = n >= 5.6 ? 0 : 0.15 + 0.65 * o;
  if (lens === 'vintage-prime') Object.assign(L, { vig: 0.3 + 0.7 * o, veil: 0.04 + 0.13 * o, edge: 0.35 + 0.75 * o, centre: 0.15 * o });
  if (lens === 'anamorphic') Object.assign(L, { vig: (wide ? 0.4 : 0.15) + 0.5 * o, veil: 0.015 * o, edge: 0.3 + 0.4 * o });
  if (lens === 'vintage-anamorphic') Object.assign(L, { vig: (wide ? 0.9 : 0.3) + 0.5 * o, veil: 0.02 + 0.12 * o, edge: 0.5 + 0.8 * o, centre: 0.3 * o });
  // Barrel: share of the half-diagonal a corner point moves (lenscorrection k1); 4 % at 28 mm, 2 % at 35 mm.
  if (ana && m.focal) L.barrel = m.focal <= 28 ? 0.04 : m.focal <= 35 ? 0.02 : 0;
  return L.vig || L.veil || L.edge || L.barrel || L.coverage || L.thorium ? L : null;
}
// Corner falloff in stops → the vignette filter's angle (measured on mid-grey, linear light: 0.3 → −0.6 stop,
// 0.4 → −1.1, 0.55 → −2.2, 0.7 → −3.8).
const VIG_TABLE = [[0, 0], [0.26, 0.2], [0.6, 0.3], [1.1, 0.4], [2.19, 0.55], [3.82, 0.7]];
export const vignetteAngle = (stops) => {
  if (!(stops > 0)) return 0;
  for (let i = 1; i < VIG_TABLE.length; i++) {
    const [s0, a0] = VIG_TABLE[i - 1];
    const [s1, a1] = VIG_TABLE[i];
    if (stops <= s1) return a0 + (a1 - a0) * (stops - s0) / (s1 - s0);
  }
  return 0.7;
};

export function textureProfile(preset, strength, mods) {
  const s = Math.max(0, Math.min(100, Number(strength))) / TEXTURE_DEFAULT; // 1 = the tuned profile
  if (!TEXTURE_PRESETS.includes(preset) || !(s > 0)) return null;
  const m = clean(mods);
  const film = FILM[preset] || null;
  const stock = film && m.stock ? film.stock[m.stock] : 1;
  // Vignette (vignette filter angle): only here, never in the prompt (5.12, Denis): the model draws a projector
  // gate (black rounded sides) at random instead of a lens falloff. One: the strongest of camera and lens.
  // Super 8 near Higgsfield's corners (corner/centre ≈ 0.85 in the matrix), 16 mm gentle.
  // In stops at the corners: Super 8 2.2, 16 mm 0.6 (the camera's own, as tuned before); the lens's by f-number.
  const lens = lensProfile(m);
  const camStops = preset === '8mm' ? 2.19 : preset === '16mm' ? 0.6 : 0;
  // On the digital pass the strength is the noise's alone: the lens keeps its own (Codex x87).
  const lensS = preset === 'noise' ? 1 : Math.min(s, 1.5);
  const vigStops = Math.max(camStops * Math.min(s, 1.5), (lens?.vig || 0) * lensS);
  // Halation: only on film, the film's own faint halo (35 mm negative keeps it tight: remjet). The Diffusion /
  // Halation filter's glow is the model's (5.12, Denis: its words give the visible red halo; the server one
  // barely showed and doubled it).
  const halation = film ? { ...film.halation, opacity: film.halation.opacity * (m.stock ? STOCK_HALATION[m.stock] : 1) } : null;
  return {
    s,
    grain: film ? { amp: film.grain * stock, size: film.size * (m.stock === 'night' ? 1.15 : 1), chroma: film.chroma } : null,
    flicker: film ? film.flicker : 0,
    // Digital sensor noise: per pixel (slightly soft after demosaicing), strongest in the shadows, more at night
    // (high ISO), a little colour noise. Not film grain: no clumps, no mid-tone peak.
    // Tape / camcorder noise (measured, atlas 08): not per pixel — the camera's chain blurs it to clumps of 1.4–2 px on a
    // 720-line picture; VHS has weak brightness noise and strong colour noise, DV moderate noise of both.
    tape: preset === 'dv' ? { amp: 4.2, size: 2.6, chroma: 0.25 } : preset === 'vhs' ? { amp: 3.2, size: 2.1, chroma: 2.8, smear: 6 } : null,
    // Modern matches a large-sensor camera at high ISO (A7S III: σ 1.8–5.2, measured). A phone's noise is far weaker
    // and smeared by its noise reduction (iPhone night: σ 0.6–1.7, clumps 0.8–1.4 px): its look is sharpening, HDR and
    // lifted shadows — the model's words — not noise.
    // ARRI (Alexa 35, low light, measured): weaker, coarser and softer, close to film grain (σ 0.5–1.9, clumps
    // 1.15–1.64 px, colour 0.8–1.65) — made like grain, in clumps that are a share of the frame.
    // alpha / beta: how the per-pixel noise and its blur follow the picture size, so the same setting reads the same at
    // any size (a sensor's own noise is per pixel: finer and stronger per pixel on a bigger picture; a phone's noise
    // reduction smears it in proportion to the picture).
    noise: preset === 'noise' && !m.noiseOff ? {
      ...(m.digital === 'phone' ? { amp: 2.4, blur: 0.75, alpha: PHONE_ALPHA, beta: 0.8 } : m.digital === 'arri' ? { amp: ARRI_AMP, clump: 2.0, chroma: ARRI_CHROMA } : { amp: 3.2, blur: 0.4, alpha: 0.8, beta: 0 }),
      amp: (m.digital === 'phone' ? 2.4 : m.digital === 'arri' ? ARRI_AMP : 3.2) * (m.stock === 'night' ? (m.digital === 'arri' ? 1.2 : 1.4) : m.stock === 'day' ? 0.8 : 1),
    } : null,
    halation,
    // Glow of the filter and of vintage lenses: in the prompt only (their words already ask for it; no double).
    mist: null,
    vignette: vignetteAngle(vigStops),
    lens: lens ? { ...lens, s: lensS } : null,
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
  // Colour noise survives the 4:2:0 colour halving better on big clumps (a big picture): the same share reads stronger
  // as the picture grows (colour/brightness 1.0 at 720p → 1.8 at 4K, measured). Scaled so it stays put.
  const cfix = Math.pow(k, -0.25);
  const chains = [];
  let n = 0;
  const label = () => `t${n++}`;

  // Light effects first (in the lens and the emulsion), mixed in RGB: in YUV a screen blend tints everything.
  let cur = label();
  chains.push(`[0:v]scale=${w}:${h},format=gbrp[${cur}]`);
  // Lens first: it shapes the light before the film or sensor sees it.
  const L = p.lens;
  if (L) {
    const ls = L.s;
    const pre = [];
    // Barrel, then scaled up just enough to push the black corners it leaves out of the frame.
    if (L.barrel) pre.push(`lenscorrection=k1=${L.barrel}:i=bilinear`, `scale=${even(w * (1 + L.barrel * 1.1))}:${even(h * (1 + L.barrel * 1.1))}`, `crop=${w}:${h}`);
    if (L.centre) pre.push(`gblur=sigma=${r2(L.centre * ls * k)}`);
    if (L.thorium) pre.push('colorchannelmixer=rr=1:gg=0.985:bb=0.9');
    if (pre.length) { const o = label(); chains.push(`[${cur}]${pre.join(',')}[${o}]`); cur = o; }
    // A radial mask (0 in the middle, 1 in the corners) drawn on a small copy of the frame itself and scaled up: cheap
    // at any size, and it ends with the video (maskedmerge here has no "shortest").
    const radial = (src, expr) => `[${src}]scale=192:108,format=gray,geq=lum='${expr}',scale=${w}:${h}:flags=bicubic,format=gbrp`;
    const R = 'hypot((X-W/2)/(W/2),(Y-H/2)/(H/2))/sqrt(2)';
    if (L.edge) {
      // Softer toward the edges: a blurred copy mixed in by the mask.
      const [a, b, c, bb, mk, o] = [label(), label(), label(), label(), label(), label()];
      chains.push(`[${cur}]split=3[${a}][${b}][${c}]`);
      chains.push(`[${b}]gblur=sigma=${r2(L.edge * ls * k)}[${bb}]`);
      chains.push(`${radial(c, `255*min(1,pow(${R}/0.9,2))`)}[${mk}]`);
      chains.push(`[${a}][${bb}][${mk}]maskedmerge[${o}]`);
      cur = o;
    }
    if (L.veil) {
      // Veiling glare: scattered light, about the frame's own local mean, laid evenly over it — lifts blacks most.
      const [a, b, bl, o] = [label(), label(), label(), label()];
      chains.push(`[${cur}]split[${a}][${b}]`);
      chains.push(`[${b}]scale=${even(w / 16)}:${even(h / 16)}:flags=area,gblur=sigma=4,scale=${w}:${h}:flags=bilinear[${bl}]`);
      chains.push(`[${a}][${bl}]blend=all_expr='A*(1-${r2(Math.min(0.2, L.veil * ls))})+B*${r2(Math.min(0.2, L.veil * ls))}'[${o}]`);
      cur = o;
    }
    if (L.coverage) {
      // The image circle ends before the corners (a vintage or wide lens on a bigger frame): steep, near-black corners.
      const [a, c, mk, o] = [label(), label(), label(), label()];
      chains.push(`[${cur}]split[${a}][${c}]`);
      chains.push(`${radial(c, `255*(1-0.96*clip((${R}-0.72)/0.28,0,1)*clip((${R}-0.72)/0.28,0,1)*(3-2*clip((${R}-0.72)/0.28,0,1)))`)}[${mk}]`);
      chains.push(`[${a}][${mk}]blend=all_mode=multiply[${o}]`);
      cur = o;
    }
  }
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
      // Highlights clip hard and flat (the camcorder's knee), the main mark of DV next to its colour; shadows lifted a
      // little. Below the knee the curve stays on the diagonal: the old two-point knee lifted every mid tone ×1.24
      // (comparison 12.04: DV mean brightness 0.39 → 0.48). Atlas target: 3–9 % of the frame clipped.
      `curves=all='${dvKnee(s)}'`,
      `unsharp=5:5:${r2(1.6 * Math.min(s, 1.6))}:5:5:0`);
  } else if (preset === 'vhs') {
    // ≈240 lines of brightness, colour far softer and late (bleeds right), edge ringing, tape noise, faint lines.
    const lines = even(Math.max(240, w * (1 - (1 - 330 / 1280) * Math.min(s, 1.3))));
    main.push(`scale=${lines}:${h}:flags=area`, `unsharp=3:3:${r2(0.9 * Math.min(s, 1.5))}:3:3:0`, 'format=yuv410p', 'format=yuv420p', `scale=${w}:${h}:flags=bicubic`,
      `chromashift=cbh=${Math.round(4 * s * k)}:crh=${Math.round(4 * s * k)}`,
      // Colour smeared sideways far more than brightness (VHS colour ≈ 40 lines): a wide horizontal blur on U and V only.
      `gblur=sigma=${r2(5 * Math.min(s, 1.5) * k)}:sigmaV=${r2(0.4 * k)}:planes=6`,
      `drawgrid=w=iw:h=${Math.max(2, Math.round(3 * k))}:t=1:c=black@${r2(Math.min(0.3, 0.08 * s))}`);
  }
  if (p.vignette > 0) main.push(`vignette=angle=${r2(p.vignette)}`);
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
    // Scaling the clump noise up smooths it by a fixed share (bicubic: σ × 0.82 for any ratio above ~1.3), so it is
    // made back up by that share. Not by the clump size: that grows with the picture and made 4K grain three times
    // stronger than 720p (atlas 09) — the same strength must look the same at any size.
    const amp = r2(p.grain.amp * s * (size > 1.15 ? 1.21 : 1) * fade);
    const [gn, g] = [label(), label()];
    // Colour grain (dye clouds): its own noise at the same clump size and timing, far weaker than the brightness grain.
    // Colour noise as strong as the brightness noise, scaled in the table below (the noise filter rounds weak strengths
    // to almost nothing, which made colour grain jump between none and too much).
    const chroma = Math.min(100, Math.round(amp * 1.7));
    chains.push(`color=c=0x808080:s=${gw}x${gh}:r=${rate},format=yuv444p,noise=c0s=${Math.min(100, Math.round(amp * 1.7))}:c0f=t:c1s=${chroma}:c1f=t:c2s=${chroma}:c2f=t,scale=${w}:${h}:flags=bicubic${size < 1.3 ? `,gblur=sigma=${r2(0.45 * k)}` : ''},format=yuv420p[${gn}]`);
    // x: the picture, y: the grain (brightness mean 126, colour 128). T: the picture's brightness 0–1 on a TV-range scale.
    const T = 'clip((x-16)/219,0,1)';
    chains.push(`[${cur}][${gn}]lut2=c0='clip(x+(y-126)*0.6*(0.3+2.8*${T}*(1-${T})),0,255)':c1='clip(x+(y-128)*${r2(0.6 * p.grain.chroma * cfix)},0,255)':c2='clip(x+(y-128)*${r2(0.6 * p.grain.chroma * cfix)},0,255)':shortest=1[${g}]`);
    cur = g;
  }

  if (p.tape) {
    const size = Math.max(1, p.tape.size * k);
    const amp = r2(p.tape.amp * s * (size > 1.15 ? 1.21 : 1));
    const [tn, g] = [label(), label()];
    chains.push(`color=c=0x808080:s=${even(w / size)}x${even(h / size)}:r=${fps},format=yuv444p,noise=c0s=${Math.min(100, Math.round(amp * 1.7))}:c0f=t:c1s=${Math.min(100, Math.round(amp * 1.7))}:c1f=t:c2s=${Math.min(100, Math.round(amp * 1.7))}:c2f=t,scale=${w}:${h}:flags=bicubic${p.tape.smear ? `,gblur=sigma=${r2(p.tape.smear * k)}:sigmaV=${r2(0.5 * k)}:planes=6` : ''},format=yuv420p[${tn}]`);
    // A little more in the shadows than in the highlights (the signal is weaker there); colour noise by its own share
    // (on VHS smeared sideways into streaks, like the colour itself).
    const T = 'clip((x-16)/219,0,1)';
    chains.push(`[${cur}][${tn}]lut2=c0='clip(x+(y-126)*0.6*(1.15-0.4*${T}),0,255)':c1='clip(x+(y-128)*${r2(0.6 * p.tape.chroma * cfix)},0,255)':c2='clip(x+(y-128)*${r2(0.6 * p.tape.chroma * cfix)},0,255)':shortest=1[${g}]`);
    cur = g;
  }

  if (p.noise) {
    // Sensor noise is per pixel of the sensor: a smaller picture averages several sensor pixels into one, so its
    // noise is weaker (σ in proportion to the picture size; tuned at 720 lines), never coarser.
    const [nn, g] = [label(), label()];
    let cl = 0.5;
    if (p.noise.clump) {
      // ARRI: clumps, a share of the frame (as film grain), so the same at any size.
      const size = Math.max(1, p.noise.clump * k);
      const amp = r2(p.noise.amp * s * (size > 1.15 ? 1.21 : 1));
      chains.push(`color=c=0x808080:s=${even(w / size)}x${even(h / size)}:r=${fps},format=yuv444p,noise=c0s=${Math.min(100, Math.round(amp * 1.7))}:c0f=t:c1s=${Math.min(100, Math.round(amp * 1.7))}:c1f=t:c2s=${Math.min(100, Math.round(amp * 1.7))}:c2f=t,scale=${w}:${h}:flags=bicubic,format=yuv420p[${nn}]`);
      cl = r2(0.6 * p.noise.chroma * cfix);
    } else {
      const amp = r2(p.noise.amp * s * Math.pow(k, p.noise.alpha));
      const chroma = Math.round(Math.min(30 * Math.max(1, k), amp * 1.6));
      // Colour noise per pixel survives the 4:2:0 halving better on a big picture: scaled back down so it stays put.
      cl = r2(Math.min(0.8, 0.5 * Math.pow(k, -0.6)));
      chains.push(`color=c=0x808080:s=${w}x${h}:r=${fps},format=yuv420p,noise=c0s=${Math.min(100, Math.round(amp * 1.7))}:c0f=t:c1s=${chroma}:c1f=t:c2s=${chroma}:c2f=t,gblur=sigma=${r2(p.noise.blur * Math.pow(k, p.noise.beta))}[${nn}]`);
    }
    // Shadows carry the noise (a sensor's read noise shows where the signal is low), highlights nearly clean.
    const T = 'clip((x-16)/219,0,1)';
    chains.push(`[${cur}][${nn}]lut2=c0='clip(x+(y-126)*(0.25+1.6*(1-${T})*(1-${T})),0,255)':c1='clip(x+(y-128)*${cl},0,255)':c2='clip(x+(y-128)*${cl},0,255)':shortest=1[${g}]`);
    cur = g;
  }

  if (preset === '8mm') {
    // Flicker, gate weave, then moving dust and scratches (made here, new every frame — never in the picture model).
    const pw = label();
    chains.push(`[${cur}]${[flickerExpr(p.flicker * s), ...weave(2 * s * k, w, h)].filter(Boolean).join(',') || 'null'}[${pw}]`);
    const dw = even(w / 6);
    const dh = even(h / 6);
    chains.push(`color=c=black:s=${dw}x${dh}:r=18,format=gray,geq=lum='if(lt(${HASH},${(0.0005 * s).toFixed(5)}),255,0)',scale=${w}:${h}:flags=bilinear,gblur=sigma=${r2(1.1 * k)}[dust]`);
    chains.push(`color=c=black:s=${w}x1:r=18,format=gray,geq=lum='if(lt(${HASH},${(0.0009 * s).toFixed(5)}),${Math.round(Math.min(255, 120 * s))},0)',scale=${w}:${h}:flags=neighbor,gblur=sigma=0.7[scr]`);
    chains.push('[dust][scr]blend=all_mode=lighten:shortest=1,format=yuv420p[dirt]');
    // Brightness only: the colour planes keep the picture (opacity 0 there).
    chains.push(`[${pw}][dirt]blend=all_mode=screen:shortest=1:c0_opacity=${r2(Math.min(1, 0.85 * s))}:c1_opacity=0:c2_opacity=0,fps=${rational(fps)}[out]`);
    return { graph: chains.join(';'), out: '[out]' };
  }
  if (preset === '16mm' || preset === '35mm') {
    // A faint flicker (16 mm ≈ 0.5 %, 35 mm ≈ 0.3 % of the mean, measured) and on 16 mm the gate weave.
    const o = label();
    const wv = preset === '16mm' ? weave(1 * s * k, w, h).join(',') : '';
    chains.push(`[${cur}]${[flickerExpr(p.flicker * s), wv].filter(Boolean).join(',') || 'null'}[${o}]`);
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

// DV knee as curve points at strength s: identity up to 0.6, then a steep knee that clips at 0.88 (s = 1), a 0.02
// toe lift; weaker strengths move every point back toward the diagonal. Extra points keep the spline from sagging.
export function dvKnee(s) {
  const t = Math.min(Math.max(s, 0), 1);
  const c = 0.88 - 0.02 * Math.max(0, Math.min(s, 1.5) - 1);
  const pts = [[0, 0.02], [0.2, 0.21], [0.4, 0.405], [0.6, 0.6], [c - 0.18, c - 0.16], [c - 0.1, 0.88], [c - 0.04, 0.97], [c, 1]];
  return [...pts.map(([x, y]) => `${r2(x)}/${r2(Math.min(1, x + (y - x) * t))}`), '1/1'].join(' ');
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
