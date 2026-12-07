// Camera look: camera, lens, focal length, aperture, filter, era, light and
// the camera move. The studio sends the chosen ids (`_dz.look`); the words a
// model gets are made here, by that model's rules (where the look goes in
// the prompt and under which block), so the browser never builds them.
//
// Words follow the official prompt guides (src/prompt-memos, their sources):
// models read the effect ("shallow depth of field", "compressed background")
// better than bare numbers, so every value carries both; real camera / film /
// lens names work as look cues. Research: docs/camera-lens-research.md.

// Seven cameras (handoff 17, §3). Modern is the default and adds nothing.
// shot + look: the camera's words for a video or picture made without a start frame
// (tested wording, §5/§7); keep: what the model must not draw. No grain, dust,
// scratches, light leaks or timestamps here: the texture filter adds those (§6), and
// drawn ones turn into real objects in a video. texture: the filter preset (§6).
// toneOnly: Kling draws a 4:3 picture with rounded corners when the medium is named,
// so it gets the colour and tone words only (§7).
// sensor: 'small' formats rarely blur the background much; 'large' do it easily.
import { PERSON_WORDS, OBJECT_WORDS } from './subject-words.js';

export const CAMERAS = [
  // texture 'noise': digital sensor noise on this server, off unless turned on (5.12).
  { id: 'modern', label: 'Modern', note: 'Clean modern picture, nothing added', texture: 'noise' },
  { id: 'film-35', label: '35mm Film', note: 'Soft highlights, film colour, fine grain', texture: '35mm',
    shot: 'Shot on 35mm motion-picture colour negative film with a spherical cinema lens',
    look: 'soft highlight roll-off with a gentle bloom on the brightest highlights, rich but slightly muted colour with warm skin and cool green-teal shadows, slightly soft detail, not digitally sharp',
    reshoot: { camera: 'on 35mm motion-picture colour negative film with a spherical cinema lens', look: 'Soft highlight roll-off with a gentle bloom on the brightest highlights, rich but slightly muted colour with warm skin and cool green-teal shadows, slightly soft detail, not digitally sharp' } },
  { id: 'film-16', label: '16mm Film', note: 'Soft, faded colour, coarse grain', texture: '16mm', sensor: 'small',
    shot: 'Shot on 16mm colour film',
    look: 'soft lower-resolution detail, slightly lifted milky blacks, warm slightly faded colours',
    // No vignette in words (5.12): the server draws it (texture.js), the model drew a projector gate instead.
    reshoot: { camera: 'on 16mm colour film', look: 'Soft lower-resolution detail, slightly lifted milky blacks, warm slightly faded colours' } },
  { id: 'super-8', label: '8mm Film', note: 'Home movie: warm cast, heavy grain, flicker', texture: '8mm', sensor: 'small', toneOnly: true,
    shot: 'A Super 8 home movie',
    // Seedance: "A Super 8 home movie" drew a 4:3 picture with black side bars with references (optics round 1, 4.12).
    seedanceShot: 'Super 8 film look{wide}',
    // Matrix 4.12 (60 combos vs Higgsfield): ours far darker in the corners (corner/centre 0.47 vs 0.85), crushed blacks and
    // more saturated; Higgsfield's 8mm vignette is moderate and only in about half the clips.
    // No vignette in words (5.12, Denis): the model drew black rounded side bars (a projector gate) at random; the server draws it.
    look: 'soft blurry detail, a warm yellow-red colour cast, slightly faded colours, faded blacks',
    keep: 'No rounded corners, no sprocket holes',
    reshoot: { camera: 'as a frame of a Super 8 home movie', look: 'Soft blurry detail, a warm yellow-red colour cast, slightly faded colours, faded blacks. No rounded corners, no sprocket holes' } },
  { id: 'dv', label: 'DV Camcorder', note: 'Home video from 2000', texture: 'dv', sensor: 'small',
    shot: 'Amateur home video from the year 2000 recorded on MiniDV tape with a consumer camcorder',
    // Seedance: the 4:3 tape format pulled black side bars (optics round 1, 4.12): the look, in widescreen.
    seedanceShot: 'Early-2000s consumer MiniDV camcorder look{wide}',
    look: 'standard-definition video, over-sharpened edges, everything in focus, the brightest areas blown out to flat white, muddy shadows, dull video colours with a slight green-magenta cast',
    keep: 'No text, no date stamp',
    reshoot: { camera: 'as a still frame of amateur home video from the year 2000 recorded on MiniDV tape with a consumer camcorder', look: 'Standard-definition video frame, over-sharpened edges, everything in focus, the brightest areas blown out to flat white, muddy shadows, dull video colours with a slight green-magenta cast. No text, no date stamp' } },
  { id: 'vhs', label: 'VHS', note: '90s tape: soft, colour bleed', texture: 'vhs', sensor: 'small', toneOnly: true,
    shot: 'A 1990s VHS home recording',
    look: 'very soft low-resolution picture, washed-out contrast with greyish blacks, blown-out highlights',
    keep: 'No text, no timestamp',
    reshoot: { camera: 'as a paused frame of a 1990s VHS home recording', look: 'Very soft low-resolution picture, washed-out contrast with greyish blacks, blown-out highlights. No text, no timestamp' } },
  { id: 'phone', label: 'Phone', note: 'Modern smartphone, everything sharp', sensor: 'small', texture: 'noise',
    shot: 'Casual video filmed on a modern smartphone main camera',
    look: 'wide-angle phone lens held close, everything in sharp focus, computational HDR with bright lifted shadows, over-sharpened crisp detail, vivid colours, clean picture with no grain, no background blur',
    // Kling (§7): tested as one block; never "stretching at the frame edges" (gives fisheye).
    // "horizontal" only at 16:9; any other ratio drops the orientation word ("vertical" is not tested).
    kling: 'Casual {orient}video filmed by a friend on a modern smartphone main camera. Wide-angle phone lens held close, everything in sharp focus, computational HDR with bright lifted shadows, over-sharpened crisp detail, vivid colours, clean picture with no grain. Not cinematic, no background blur.',
    // §7 (23.11): how a phone moves, and no phone in the picture (Seedance drew one on the table).
    // Tested once on Kling and Seedance; untested on Wan and the other models. "phone" names the camera only.
    behaviour: 'Handheld phone video - small natural hand shake and slow drift, casual slightly off-centre framing, the exposure adjusts once, one brief autofocus breath. No phone or other device is visible in the picture',
    klingOnly: 'One continuous shot, no cuts',
    // No re-shoot wording: Phone widens the frame by canvas extension instead (§5.1, canvasPrompt).
  },
  // Cameras from before 23.11: kept as stored (settings, storyboards, history), shown and sent as Modern.
  { id: 'digital', label: 'Digital Cinema', as: 'modern', hidden: true },
  { id: 'large-format', label: 'Large Format', as: 'modern', hidden: true, sensor: 'large' },
  { id: 'imax-70', label: 'IMAX 70mm', as: 'modern', hidden: true, sensor: 'large' },
];
// The camera whose words and filter apply (an old camera → Modern, which has none).
export const cameraOf = (id) => { const c = CAMERAS.find((x) => x.id === id) || null; return c?.as ? CAMERAS.find((x) => x.id === c.as) : c; };
// The texture filter preset for a look (§6): film and video cameras only.
export const textureOf = (look) => (look && look.on !== false ? cameraOf(look.camera)?.texture || null : null);
// What else of the look changes the server texture (docs/research/server-look/02-profile-spec.md): the lens
// (vignette, anamorphic streaks; their glow and the Diffusion / Halation filter's halo are the model's) and the
// light, which picks the film stock: night and lamp-lit scenes are shot on fast tungsten stock (coarser grain),
// daylight scenes on slow daylight stock (finer). Only with a film or video camera (textureOf).
const NIGHT_LIGHTS = ['neon', 'moonlight', 'low-key', 'practical', 'blue-hour'];
const DAY_LIGHTS = ['natural', 'golden-hour', 'overcast', 'hard-sun', 'high-key', 'studio'];
export const textureModsOf = (look) => {
  const preset = textureOf(look);
  // Camera on Auto: still a lens pass when a lens or an aperture is chosen (on the digital, noise-less pass).
  if (!preset && !(look && look.on !== false && (look.lens || look.aperture))) return null;
  // The lens pass (texture.js lensProfile) on every camera: a chosen lens, or a Clean one when only the aperture is set.
  // The phone's lens is its own (no lens pass).
  const lens = look.camera === 'phone' ? null : ['clean', 'anamorphic', 'vintage-anamorphic', 'vintage-prime'].includes(look.lens) ? look.lens : (!look.lens && look.aperture ? 'clean' : null);
  const n = lens ? APERTURES.find((a) => a.f === look.aperture)?.n || null : null;
  // Within the lens's own range (a 12 mm vintage anamorphic does not exist: no maximum barrel from a forged focal).
  const range = byId(LENSES, lens)?.focal;
  const focal = lens && Number(look.focal) > 0 ? (range ? Math.max(range[0], Math.min(range[1], Number(look.focal))) : Number(look.focal)) : null;
  const stock = NIGHT_LIGHTS.includes(look.light) ? 'night' : DAY_LIGHTS.includes(look.light) ? 'day' : null;
  // Phone: its own, weaker sensor noise (a phone's noise reduction), apart from Modern's.
  // Modern: the noise kind — high-ISO mirrorless (default) or ARRI (coarse, soft, film-like; look.noise = 'arri').
  const digital = preset === 'noise' ? (look.camera === 'phone' ? 'phone' : look.noise === 'arri' ? 'arri' : null) : null;
  const extra = { ...(n ? { n } : {}), ...(focal ? { focal } : {}), ...(lens && look.coverage === true ? { coverage: true } : {}), ...(lens && look.thorium === true ? { thorium: true } : {}), ...(digital ? { digital } : {}) };
  return lens || stock || digital ? { lens, stock, ...extra } : null;
};
// With a start frame (§4, rule 1): no camera, lens or aperture words, only this line.
export const KEEP_FRAME = 'Keep the lens, focus, colour and image texture of the first frame unchanged for the whole clip.';

// focal: the range this kind of lens is made in; aperture: the widest f-number where its effect shows.
export const LENSES = [
  { id: 'clean', label: 'Clean Prime', note: 'Sharp, neutral, modern', text: 'modern spherical prime lens, clinically sharp, neutral rendering' },
  { id: 'vintage-prime', effect: 'soft diffused warm picture, highlights bloom slightly, lower contrast', label: 'Vintage Prime', note: 'Soft contrast, warm flare', text: 'vintage cinema prime lens, soft contrast, warm bloom on bright highlights', focal: [16, 135] },
  { id: 'anamorphic', effect: 'oval out-of-focus highlights in the background, slight softening at the frame corners, slightly muted colours', label: 'Anamorphic', note: 'Oval bokeh, streak flares, widescreen', text: 'anamorphic lens, oval bokeh, bright lights in frame flare in thin horizontal blue streaks, 2.39:1 widescreen feel', focal: [24, 135], wide: true },
  { id: 'vintage-anamorphic', effect: 'lower-contrast picture: deep blacks lifted into a milky filmic floor, slightly desaturated colours, a soft glow around the brightest highlights, oval bokeh', label: 'Vintage Anamorphic', note: 'Warm streaks, soft edges', text: 'vintage anamorphic lens, warm amber streak flares, soft edges, oval bokeh', focal: [35, 135], wide: true },
  { id: 'petzval', effect: 'swirling out-of-focus background, sharp centre falling off to the edges', label: 'Petzval Swirl', note: 'Swirling bokeh portrait lens', text: 'Petzval portrait lens, swirling bokeh, sharp center falling off to the edges', focal: [50, 85], maxAperture: 2 },
  { id: 'macro', effect: 'extreme close-up detail', label: 'Macro', note: 'Extreme close detail', text: 'macro lens, extreme close-up detail', focal: [50, 135] },
  { id: 'fisheye', effect: 'strong barrel distortion, straight lines curve near the frame edges', label: 'Fisheye', note: 'Strong curved distortion', text: 'fisheye lens, strong barrel distortion, straight lines curve near the frame edges', focal: [8, 16] },
  { id: 'tilt-shift', effect: 'miniature effect, narrow tilted plane of focus', label: 'Tilt-Shift', note: 'Miniature effect', text: 'tilt-shift lens, miniature effect, narrow tilted plane of focus', focal: [16, 85] },
  { id: 'vintage-zoom', effect: 'soft picture, slight focus breathing', label: 'Vintage Zoom', note: '70s zoom look', text: 'vintage cinema zoom lens, soft, slight focus breathing' },
];

export const FILTERS = [
  { id: 'diffusion', label: 'Diffusion / Halation', note: 'Glowing highlights, softer skin', text: 'Black Pro-Mist diffusion filter, glowing halation around highlights',
    // Block mode (Kling, Seedance): the visible result, no filter name (optics round 1 vs Higgsfield, 4.12).
    // Matrix 4.12: Higgsfield's Halation is brighter, with lifted blacks and lower saturation; ours came out darker and more saturated.
    effect: 'strong film halation: every bright highlight has a glowing red-orange halo bleeding into the dark around it; slightly lifted blacks, softer contrast, slightly desaturated colours' },
];

// Seedance (controls 4.12): "shot on a 24mm / 85mm lens" changed nothing; the perspective in words did
// (strong for wide, weaker for long). No mm and no "lens" in these lines. 35 and 50 add nothing.
// The wide line is the tested one without the scene's objects, plus the face guard (untested);
// the long line is the tested one without "softly out of focus" (that is the aperture's job).
export const SEEDANCE_PERSPECTIVE = {
  wide: 'Wide-angle perspective: the camera is close to the subject, so whatever is near the camera looks large and the space recedes far behind. Faces and hands keep natural proportions.',
  long: 'Telephoto perspective: the camera is far from the subject, so the background looks compressed and close behind them; only a narrow slice of it is visible.',
};
export const perspectiveOf = (mm) => (mm == null ? null : mm <= 24 ? 'wide' : mm >= 85 ? 'long' : null);
// Seedance (controls 4.12, vs Higgsfield DV + anamorphic): the slight wording bowed the counter edge like
// Higgsfield's; the strong one gave a round fisheye. Only a camcorder with an anamorphic lens.
export const SEEDANCE_BARREL = 'slight barrel distortion: straight lines near the frame edges bow gently outward while the centre stays natural';
const BARREL_PAIRS = { dv: ['anamorphic', 'vintage-anamorphic'] };
// Face close-ups: keep the eyes the focus target (Dreamina / BytePlus creators' wording; untested alone).
export const EYES_SHARP = 'Both eyes stay sharp.';
// Fisheye on Seedance (controls 4.12: strong barrel words gave a round black-bordered picture): guard faces
// without implying there is one (Dreamina wide-angle skill; Codex x81). Untested.
export const FISHEYE_FACES = 'any face in the frame keeps natural proportions';

export const FOCALS = [
  { mm: 12, text: 'ultra-wide, strong perspective distortion' },
  { mm: 16, text: 'very wide, exaggerated depth' },
  { mm: 24, text: 'wide, expansive' },
  { mm: 35, text: 'natural documentary perspective' },
  { mm: 50, text: 'normal human-eye perspective' },
  { mm: 85, text: 'portrait lens, compressed background' },
  { mm: 135, text: 'telephoto, strong background compression' },
  { mm: 200, text: 'long telephoto, flattened depth' },
];

export const APERTURES = [
  { f: 'f/1.4', n: 1.4, text: 'very shallow depth of field, creamy bokeh' },
  { f: 'f/2', n: 2, text: 'shallow depth of field, soft background' },
  { f: 'f/2.8', n: 2.8, text: 'shallow depth of field, subject isolated' },
  { f: 'f/4', n: 4, text: 'moderate depth of field' },
  { f: 'f/5.6', n: 5.6, text: 'balanced depth of field' },
  { f: 'f/8', n: 8, text: 'deep depth of field' },
  { f: 'f/11', n: 11, text: 'deep focus, sharp foreground to background' },
  { f: 'f/16', n: 16, text: 'everything in sharp focus' },
];

// Block mode (docs/ux/43 §3, 44 §C): shot size for FRAMING. The wording states the target
// itself through the frame edges (stage 13/15 wording, measured in REPORT-shot-size.md). Nothing outside the
// frame is named, not even as "outside the frame": it pulls the shot wider (docs/ux/46 §9, stages 21–22).
// "knees" is untested. A target, not a guarantee: runs differ by about ×1.3.
export const SHOTS = [
  { id: 'full', label: 'full body', framing: 'Full-body shot. Top edge of the frame just above the head, bottom edge just below the feet. The whole body from head to feet is visible, with floor under the feet.' },
  { id: 'knees', label: 'knees up', framing: 'Knees-up shot. Top edge of the frame just above the head, bottom edge at the knees.' },
  { id: 'waist', label: 'waist up', framing: 'Waist-up shot. Top edge of the frame just above the head, bottom edge at the waist. The head is in the upper third of the frame.' },
  { id: 'head-shoulders', label: 'head and shoulders', framing: 'Head-and-shoulders shot. Top edge of the frame just above the head, bottom edge at mid-chest.' },
  { id: 'face', label: 'face', framing: 'Face close-up. Top edge of the frame at the hairline, bottom edge just below the chin. The face fills the frame.' },
];
// An action with the hands and an object (a cup to the lips, a phone, chopsticks): Seedance sometimes builds the
// frame on the hands and cuts the head (12.09 day_K_1, 1 of 3 with the same text). Said next to the held frame (6.12).
const HANDS_OBJECT = /\b(?:lifts?|lifting|raises?|raising|holds?|holding|brings?|bringing|sips?|sipping|drinks?|drinking|eats?|eating|pours?|pouring|types?|typing|scrolls?|scrolling)\b[^.,;!?]{0,40}\b(?:cup|mug|glass|bottle|phone|chopsticks|fork|spoon|bowl|book|shaker|jigger|knife|camera|cigarette|pen)s?\b/i;
// The author asks the camera to follow the hands or the object: no anchor (Codex x92).
const FOLLOWS_HANDS = /\b(?:camera|frame|shot)\b[^.]{0,40}\b(?:follows?|tracks?|reframes?|pans?|tilts?|moves?)\b[^.]{0,40}\b(?:hands?|cup|glass|phone|bottle|object)\b|\bclose-?up (?:of|on) (?:the |her |his |their )?(?:hands?|cup|glass|phone)\b/i;
export const HANDS_ANCHOR = 'The frame does not follow the hands or what they hold: they move inside the frame.';
export const handsAction = (text) => HANDS_OBJECT.test(String(text || '')) && !FOLLOWS_HANDS.test(String(text || ''));
export const HOLD_PROMPT_FRAME = 'Frame the shot exactly as the prompt describes: keep its camera angle, camera height and shot size for the whole clip, unless the prompt asks for a camera move.';
export const HOLD_PROMPT_START = 'Start from exactly the camera angle, camera height and shot size the prompt describes.';
export const HOLD_CLOSE = 'The camera never moves back and never zooms out. The framing is identical from the first frame to the last.';
// Focal length → default shot size (doc 42, answer 3). A shot size set elsewhere wins.
export const FOCAL_SHOT = { 12: 'full', 16: 'full', 24: 'full', 35: 'knees', 50: 'waist', 85: 'head-shoulders', 135: 'face', 200: 'face' };
// Object as the main subject (docs/ux/50 §2, 51 §3): the share of the frame the object takes, by focal
// length. 50 and 85 are tested (H1, G3 in REPORT-shot-size); 24, 35 and 135 are untested.
export const OBJECT_SHOTS = [
  { id: 'obj-small', label: 'object small in the scene', framing: 'The main object is small in the frame, with plenty of the scene around it.' },
  { id: 'obj-third', label: 'about one third of the frame', framing: 'The main object takes about one third of the frame height, with the scene around it.' },
  { id: 'obj-half', label: 'about half of the frame', framing: 'The main object takes about half of the frame height. Top edge of the frame well above the object, bottom edge a little below its base.' },
  { id: 'obj-three-quarters', label: 'about three quarters of the frame', framing: 'Close product shot of the main object. It takes three quarters of the frame height. Top edge of the frame is just above its top, bottom edge just below its base.' },
  { id: 'obj-detail', label: 'a detail fills the frame', framing: 'Macro shot. A detail of the main object fills the frame.' },
];
export const FOCAL_OBJECT = { 12: 'obj-small', 16: 'obj-small', 24: 'obj-small', 35: 'obj-third', 50: 'obj-half', 85: 'obj-three-quarters', 135: 'obj-detail', 200: 'obj-detail' };
const CLOSE_OBJECT = new Set(['obj-three-quarters', 'obj-detail']);
export const SUBJECTS = ['person', 'object', 'none'];
// Storyboard shot sizes (dzDirector.js SHOT_SIZES) → ours.
const STORYBOARD_SHOT = { 'extreme wide': 'full', wide: 'full', full: 'full', 'medium wide': 'knees', medium: 'waist', 'medium close-up': 'head-shoulders', 'close-up': 'face', 'extreme close-up': 'face', insert: null };
// "insert" (a detail of an object) has no person to frame: no FRAMING.
export const shotOf = (v) => SHOTS.find((x) => x.id === v)?.id || STORYBOARD_SHOT[String(v || '').toLowerCase()] || null;
// FOCUS from the aperture: only the three steps tested in stage 9 (REPORT7 §8). The middle
// step is measurably softer but looks almost like the deep one; Kling may move closer on the shallow one.
const FOCUS_STEPS = [
  { max: 2.8, text: 'Subject critically sharp. Background fully defocused: lights become large soft glowing discs, background details unreadable.', noLights: 'Subject critically sharp. Background fully defocused, background details unreadable.' },
  { max: 5.6, text: 'Subject sharp. Background slightly soft: background objects still readable, their edges gently softened.' },
  // Stage 16 (docs/ux/39, measured in REPORT-shot-size): "equally sharp … not blurred at all", as its own
  // FOCUS block, lifted Seedance's background sharpness 2.3× (to Kling's level). The tested line named the
  // scene's own objects; this is the same wording without them.
  { max: Infinity, text: 'Deep focus. Everything in the frame is equally sharp, from the subject to the far background. The background is not blurred at all.' },
];
// Seedance: no fixed steps any more — the optics calculator below (5.12) picks the words.

// ── Depth of field from the optics (5.12) ─────────────────────────────────────
// How soft the background really is, from the thin-lens formula: shot size (how much of the person the frame
// holds → camera distance for this focal length), focal length, aperture and the camera's frame size, with the
// background a few metres behind. Result: the blur disc as a share of the frame width, then a level the model
// gets in words (what is seen, never numbers). Medium 50 mm f/1.4 ≈ 1.4 % (clearly soft), close-up 85 mm f/1.4 ≈ 8 %
// (dissolved), full body 24 mm f/1.4 ≈ 0.3 % (slight), any small-format camera ≈ sharp.
// Person height inside the frame per shot size (m); the frame's short side covers about this much.
export const SHOT_HEIGHT_M = { full: 2.0, knees: 1.4, waist: 1.0, 'head-shoulders': 0.6, face: 0.35 };
// Frame size against full frame (36 × 24 mm): Super 35 1.4, 16 mm 2.8, Super 8 5.5, camcorders 7, phones 6.
export const CROP = { modern: 1, 'film-35': 1.4, 'film-16': 2.8, 'super-8': 5.5, dv: 7, vhs: 7, phone: 6 };
// Shot size the author already wrote (their Framing line), so the blur follows their frame, not a default.
export const SHOT_WORDS = [
  ['face', /\b(extreme close-?up|face close-?up|close-?up of (?:her|his|the) face|the face fills)/i],
  ['head-shoulders', /\b(head[- ]and[- ]shoulders|medium close-?up|chest[- ]up|close-?up)\b/i],
  ['waist', /\b(waist[- ]up|medium shot|mid shot|from the waist)\b/i],
  ['knees', /\b(knees[- ]up|cowboy shot|medium wide|medium-wide)\b/i],
  ['full', /\b(full[- ]body|full[- ]length|full shot|wide shot|long shot|head to (?:toe|feet))\b/i],
];
export const shotFromText = (text) => {
  // Only the author's own framing line: "a close-up photograph" in the action is not the shot size (Codex x84).
  const line = String(text || '').split('\n').find((l) => /^\s*(?:framing\b|FRAMING\b)/i.test(l)) || '';
  return SHOT_WORDS.find(([, re]) => re.test(line))?.[0] || null;
};
export function blurShare({ focal = 35, n, shot = 'waist', camera = 'modern', behind = 3 } = {}) {
  if (!(n > 0)) return null;
  const crop = CROP[camera] || 1;
  const f = focal / crop; // the real focal length on that smaller frame, same picture
  const m = (24 / crop) / ((SHOT_HEIGHT_M[shot] || 1) * 1000); // magnification: frame height / person height
  const s = (f * (1 + m)) / m; // subject distance, mm
  const d = s + behind * 1000;
  const c = ((f * f) / n) * (d - s) / (d * (s - f)); // blur disc on the frame, mm
  return (100 * c) / (36 / crop);
}
// Rule for every engine wording (Denis, 6.12): the video model follows the visible result on the subject, not
// technical settings — the engine turns optics and framing into what is seen (frame edges, blur of the things behind,
// bokeh shape), never numbers or degrees.
// Levels in words (Seedance, docs/research/hf-pilot/controls 5.12): the strongest wording follows Higgsfield's own
// Seedance guide ("aperture wide open, thin focus … dissolved into bokeh"), the softer ones the doc form
// (subject sharp + what the background looks like).
export const DOF_LEVELS = [
  // "Nothing readable" made Seedance drop the place reference for a plain wall (5.12, close-up F1a/F2a): the place stays
  // recognisable by its colours and lights.
  { id: 'dissolved', min: 3.5, text: 'Aperture wide open, very thin focus: only the subject is sharp; everything behind melts into smooth soft colour shapes and lights into large glowing discs, the place still recognisable by its colours and lights.' },
  { id: 'strong', min: 1.6, text: 'Aperture wide open, thin focus: the subject is sharp; everything behind dissolves into soft blurry shapes and lights into large glowing discs; background details unreadable.' },
  { id: 'soft', min: 0.7, text: 'Shallow focus: the subject is sharp; the background is clearly soft, its larger shapes still read but its small details do not; small lights become soft discs.' },
  { id: 'slight', min: 0.25, text: 'Natural depth of field: the subject is sharp; the background is only slightly soft and clearly readable.' },
  { id: 'sharp', min: -1, text: 'Deep focus: everything from the subject to the far background is sharp.' },
];
// With a soft background the reference picture of the place (always sharp) pulls toward a sharp copy: say what to
// take from it. Untested on its own (5.12: no measurable gain alone; part of the softest combination).
export const DOF_PLACE = 'The place from the references keeps its layout, materials and colours, but in this shot it is the out-of-focus background.';
// Camera distance for the frame (5.12, close-up F3: frame edges + distance gave the closest frame). Seedance reads
// distances in words well (Higgsfield's guide: "camera 4 meters from the face"). Rounded to half a metre.
export function cameraDistance({ focal = 35, shot = 'waist', camera = 'modern' } = {}) {
  const crop = CROP[camera] || 1;
  const f = focal / crop;
  const m = (24 / crop) / ((SHOT_HEIGHT_M[shot] || 1) * 1000);
  return Math.max(0.5, Math.round(((f * (1 + m)) / m / 1000) * 2) / 2);
}
const metres = (d) => (d === 0.5 ? 'half a metre' : d === 1 ? 'one metre' : d === 1.5 ? 'one and a half metres' : `${String(d).replace(/\.5$/, ' and a half')} metres`);
// What the lens does to the blurred lights, only where the background is soft enough to show it (5.12, lens research 03).
export const BOKEH_SHAPE = {
  anamorphic: 'out-of-focus lights are tall vertical ovals',
  'vintage-anamorphic': 'out-of-focus lights are tall vertical ovals with soft glowing edges',
  'vintage-prime': 'toward the frame edges the out-of-focus lights stretch into curved cat\'s-eye shapes that swirl around the centre',
  petzval: 'the out-of-focus background swirls in a circle around the centre of the frame',
};
export const dofLevel = (share) => (share == null ? null : DOF_LEVELS.find((l) => share >= l.min));
const MODEL_STEP_UP = { soft: 'strong', strong: 'dissolved' };
export const modelLevel = (level) => (level && MODEL_STEP_UP[level.id] ? DOF_LEVELS.find((l) => l.id === MODEL_STEP_UP[level.id]) : level);
// What the optics give for this frame, for the text-model layer (Adapt) to write with the scene's own objects (5.12:
// naming what is behind the subject — "two red lanterns and the steel shelves" — kept the place, gave more blur and a
// closer frame than generic words). Seedance only (the calculator is tuned there). Null when there is nothing to say.
const LEVEL_GUIDE = {
  dissolved: 'very strong: only the subject is sharp; each thing behind the subject melts into smooth soft shapes of its own colour, lights into large glowing discs',
  strong: 'strong: the subject is sharp; the things behind are soft blurry shapes of their own colours, lights become large glowing discs; their details are unreadable',
  soft: 'clear: the subject is sharp; the things behind are clearly soft, their larger shapes still read, small details do not; small lights become soft discs',
  slight: 'slight: the subject is sharp; the background is only a little soft and clearly readable',
  sharp: 'none: everything from the subject to the far background is sharp',
};
// Reference roles (6.12, plan-phase1-finish §3.2): what a reference picture is for. Set by the person in the studio
// (UI to come) or guessed from the prompt ("@Image2 is the ramen shop").
export const REF_ROLES = ['character', 'place', 'background-piece', 'object', 'style'];
const PLACE_WORDS = /\b(?:shop|store|restaurant|bar|pub|caf[eé]|diner|kitchen|room|bedroom|street|alley|office|studio|interior|apartment|flat|house|hall|club|lobby|corridor|place|location|setting|background|backdrop|forest|beach|park|city|square|stage|garage|warehouse|library|church|station|market)\b/i;
// A person in the frame (for person framing words: head, waist, chest): named, a pronoun, a body framing, or a
// shot size chosen in the panel (Codex x94: an object scene got head and floor words from the old 'person' default).
const GROUP_FRAME = /\b(?:whole (?:table|group|family|team|band)|all (?:two|three|four|five|six|of them)|both of them|the (?:two|three|four|five|six) of them|the group|everyone|two-shot|group shot|(?:two|three|four|five|six) (?:friends|people|women|men))\b/i;
const PERSON_HINT = /\b(?:woman|women|man|men|girl|boy|person|people|character|face|she|he|her|him|his|they|them|someone|bartender|actor|actress|child|kid|waist|head[- ]and[- ]shoulders|chest|knees|full[- ]body)\b/i;
const REF_PERSON_WORDS = /\b(?:woman|man|girl|boy|person|people|character|face|she|he|bartender|actor|actress|child|dog|cat)\b/i;
// Roles the studio sent ({ "@image2": "place" }), cleaned: known roles and @tags only.
export function cleanRoles(input) {
  if (!input || typeof input !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(input).slice(0, 40)) {
    const tag = `@${String(k).replace(/^@/, '').toLowerCase()}`;
    if (/^@[a-z][a-z0-9_]{0,30}$/.test(tag) && REF_ROLES.includes(v)) out[tag] = v;
  }
  return out;
}
// The tag of the place's reference: from the roles, else the first "@tag is/defines … <a place word>" in the prompt.
export function placeTagOf(text, roles = {}) {
  const set = Object.entries(cleanRoles(roles)).find(([, r]) => r === 'place');
  // The tag as the prompt spells it (@Image2), when it is there.
  if (set) return new RegExp(`${set[0]}\\b`, 'i').exec(String(text || ''))?.[0] || set[0];
  const re = /(@(?:image|img)\d+)\s*(?:is|defines|shows|=|:|—|-)\s*([^.;\n]{0,80})/gi;
  for (const m of String(text || '').matchAll(re)) {
    if (PLACE_WORDS.test(m[2]) && !REF_PERSON_WORDS.test(m[2])) return m[1];
  }
  return null;
}

// Frame edges of a shot size without its name ("Top edge … bottom edge at mid-chest."): added to a framing line that
// names the shot but not where the frame ends (6.12, comparison 12.04: "head-and-shoulders close-up" alone came out
// waist-up in about 5 of 9 clips; with the edges the close-ups of 11.93 held).
// Seedance only (12.28): "Head-and-shoulders … bottom edge at mid-chest" came out chest-up or wider (12.24: 4 of 4; with
// the edges moved to the first line or said as a visible result: the same). Written one step tighter — "Close-up", the
// frame ending just below the shoulders — it gave head and shoulders (2 of 2): Seedance follows the size words
// literally, and the blur words widen the shot (stage 16). Kling keeps the common ladder (measured separately).
const SEEDANCE_SHOTS = { 'head-shoulders': { name: 'close-up', framing: 'Close-up. Top edge of the frame at the top of the hair, bottom edge just below the shoulders.' } };
export const shotFraming = (id, family = null) => (family === 'seedance' && SEEDANCE_SHOTS[id]?.framing) || SHOTS.find((x) => x.id === id)?.framing || '';
export const shotEdges = (id, family = null) => shotFraming(id, family).replace(/^[^.]+\.\s*/, '');
// A framing text that already says where the frame ends: ours is not added.
// "Fills the frame" alone is not an edge: it is the line that came out waist-up in 12.04.
// (Dry run 7.12: "the counter edge runs level across the bottom of the frame at her waist" read as an edge — it is not.)
export const HAS_EDGES = /\b(?:top|bottom) edge\b|\b(?:top|bottom) edges? of the frame\b/i;
// Parts of the Seedance focus wording that are checked one by one (6.12: the engine fills only what a hand-written or
// Auto-direct framing left out, instead of all or nothing).
export const HAS_DISTANCE = /\b(?:metres?|meters?|half a metre)\s+(?:away|from)\b/i;
// The level sentence itself (12.06: Auto-direct's own words for the blur — "the shelves are soft shapes" — gave a sharper
// background than the engine's tested sentence: bar f/1.4 14.0 against 9.0 by the mask metric; ramen 9.1 against 8.6).
// It is added unless the prompt already carries one of the tested level phrases; the scene's own words stay beside it.
export const HAS_LEVEL = /\b(?:very thin focus|thin focus|shallow focus|deep focus|natural depth of field|aperture wide open)\b/i;
export const HAS_FOCUS = /\b(?:in focus|out of focus|out-of-focus|focus|bokeh|blur\w*|defocus\w*|depth of field|melts?|dissolves?|(?:glowing|soft|large|round) discs?|(?:is|are|stays?|remains?|kept) (?:razor-|perfectly |fully )?sharp|softens?|softened)\b/i;
export const HAS_SHAPE = /\b(?:ovals?|oval-shaped|cat'?s[- ]eyes?|swirl\w*)\b/i;
export const HAS_PLACE_ROLE = /\b(?:out[- ]of[- ]focus|blurred|soft|defocused) (?:background|backdrop)\b|\bin this shot it is the\b|\b(?:background|place) (?:is|stays|remains) (?:out of focus|soft|blurred)\b/i;
// The Seedance focus wording for this look, as separate parts (null where there is nothing to say).
// The level wording's "lights into large glowing discs" is written only when the scene has light sources (Denis,
// 6.12: nothing is drawn that the scene does not have). Without lamps, signs, candles or screens in the text it made
// Seedance put lights in the background (12.11: fairy lights behind candles, city lights behind a bedside lamp,
// glowing street lamps in a day street). "The only light is the lamp" also means no lights behind.
const ONLY_LIGHT = /\b(?:the only light|only light(?:ing)? (?:is|comes)|lit only by|no other lights?)\b/i;
const LIGHT_SOURCES = /\b(?:lamps?|lamplight|lanterns?|(?:light ?)?bulbs?|lightbulbs?|neon (?:signs?|lights?|tubes?)|neon|candles?|candlelight|chandeliers?|sconces?|pendant lights?|desk lights?|table lights?|led strips?|leds?|practicals?|light fixtures?|streetlamps?|street ?lights?|lamp ?posts?|traffic lights?|headlights?|headlamps?|tail ?lights?|city lights|string lights|fairy lights|christmas lights|fluorescent (?:tubes?|lights?|lamps?)|tube lights?|ceiling lights?|spotlights?|floodlights?|torch(?:es)?|flashlights?|fireplace|firelight|campfire|bonfire|embers|flames?|(?:tv|television|computer|phone|laptop|cinema) screens?|screens? glow|monitors? glow|glowing (?:screens?|monitors?|signs?)|illuminated signs?|backlit signs?|lit signs?|signs? glow|projectors?|televisions?|tvs?)\b/i;
const NEGATED = /\b(?:no|not|without|never|remove)\s+(?:\w+\s+){0,2}$/i;
const withoutLights = (t) => t.replace(/ and lights into large glowing discs/, '').replace(/, lights into large glowing discs/, '').replace(/; small lights become soft discs/, '').replace(/by its colours and lights/, 'by its colours and shapes');
export const onlyLight = (text) => ONLY_LIGHT.test(String(text || ''));
// A light source named in the text, not negated ("no lamps"), and not a single allowed source ("the only light is…").
export function sceneHasLights(text) {
  const t = String(text || '');
  if (onlyLight(t)) return false;
  const re = new RegExp(LIGHT_SOURCES.source, 'gi');
  for (let m = re.exec(t); m; m = re.exec(t)) if (!NEGATED.test(t.slice(Math.max(0, m.index - 30), m.index))) return true;
  return false;
}
// The level guide for Adapt without the lights part when the scene has no light sources.
const guideFor = (id, text) => {
  const plain = LEVEL_GUIDE[id].replace(/, lights (?:into|become) large glowing discs/, '').replace(/; small lights become soft discs/, '').replace(/by its colours and lights/, 'by its colours and shapes');
  return sceneHasLights(text) && plain !== LEVEL_GUIDE[id] ? `${plain}; only the lights the scene has behind the subject become large glowing discs` : plain;
};
export function focusParts(look, { userText = '', shot = null, placeTag = null } = {}) {
  const l = look || {};
  if (l.on === false) return null;
  const ap = APERTURES.find((a) => a.f === l.aperture);
  if (!ap) return null;
  const cam = cameraOf(l.camera);
  const shotUsed = l.shot || shotFromText(userText) || shot || 'waist';
  const level = modelLevel(dofLevel(blurShare({ focal: l.focal || 35, n: ap.n, shot: shotUsed, camera: cam?.id || 'modern' })));
  const soft = ['dissolved', 'strong', 'soft'].includes(level.id);
  const lensId = byId(LENSES, l.lens)?.id;
  // The place line only when there is a place among the references (12.06: the bar, with a character reference
  // only, got "the place from the references" — there was none).
  const refs = Boolean(placeTag) || (!/@(?:image|img)\d/i.test(userText) && /\breferences?\b/i.test(userText));
  return {
    level: level.id,
    soft,
    dist: l.focal ? `The camera is about ${metres(cameraDistance({ focal: l.focal, shot: shotUsed, camera: cam?.id || 'modern' }))} from the subject.` : null,
    // "Aperture wide open" only when it is (f/2 or wider): a soft background at f/4 comes from the frame, not the iris.
    // Never lights of its own (Denis, 6.12; Codex x94): the scene's own lights behind the subject are named by the text
    // model from the scene brief ("the lanterns behind her become large discs"); the engine's sentence adds none.
    text: withoutLights(ap.n <= 2 ? level.text : level.text.replace(/^Aperture wide open, (\w)/, (_, c) => c.toUpperCase())),
    shape: soft && BOKEH_SHAPE[lensId] && (lensId === 'petzval' || sceneHasLights(userText)) ? `${BOKEH_SHAPE[lensId][0].toUpperCase()}${BOKEH_SHAPE[lensId].slice(1)}.` : null,
    place: soft && refs ? placeLine(placeTag) : null,
  };
}
// With a soft background the reference picture of the place (always sharp) pulls toward a sharp copy: say which
// picture is the place and that here it is out of focus — by its tag when the place's reference is known.
export const placeLine = (tag) => (tag
  ? `${tag} is the place: it keeps its layout, materials and colours, but in this shot it is the out-of-focus background.`
  : DOF_PLACE);

// Near: things within about half a metre behind the subject (the counter at her elbow); middle: a metre or two
// (shelves, a back counter); far: the back wall and its lights, four metres or more.
export const BACKGROUND_ZONES = [['near', 0.5], ['middle', 1.5], ['far', 4]];
export function opticsBrief(look, userText = '', family = null) {
  const l = cleanLook(look);
  if (!l || l.on === false || family !== 'seedance') return null;
  const ap = APERTURES.find((a) => a.f === l.aperture);
  if (!ap && !l.focal) return null;
  const cam = cameraOf(l.camera);
  const subject = l.subject || (l.shot || PERSON_HINT.test(userText) ? 'person' : 'none');
  const authorShot = shotFromText(userText);
  const shot = l.shot || authorShot || (l.focal && subject === 'person' ? FOCAL_SHOT[l.focal] : null) || 'waist';
  const out = { shot_size: SHOTS.find((x) => x.id === shot)?.label || shot };
  if (!authorShot && !l.shot && l.focal && subject === 'person') out.shot_frame = shotFraming(shot, 'seedance');
  if (l.focal) out.camera_distance = metres(cameraDistance({ focal: l.focal, shot, camera: cam?.id || 'modern' }));
  if (ap) {
    const level = modelLevel(dofLevel(blurShare({ focal: l.focal || 35, n: ap.n, shot, camera: cam?.id || 'modern' })));
    out.background_blur = guideFor(level.id, userText);
    // The tested sentence for this level, to be written word for word (12.06: Astra's own blur words alone blurred less).
    out.level_sentence = focusParts(l, { userText, shot })?.text || level.text;
    // Zones of the background by how far behind the subject they are (6.12, §3.3): things close behind blur less than
    // the far wall. Only when the zones differ (a sharp or barely soft background is one zone).
    const zones = BACKGROUND_ZONES.map(([name, behind]) => [name, modelLevel(dofLevel(blurShare({ focal: l.focal || 35, n: ap.n, shot, camera: cam?.id || 'modern', behind })))]);
    if (new Set(zones.map(([, z]) => z.id)).size > 1) out.background_zones = Object.fromEntries(zones.map(([name, z]) => [name, guideFor(z.id, userText)]));
    const lensId = byId(LENSES, l.lens)?.id;
    if (['dissolved', 'strong', 'soft'].includes(level.id) && BOKEH_SHAPE[lensId]) out.out_of_focus_lights = BOKEH_SHAPE[lensId];
  }
  return out;
}

export const ERAS = [
  { id: '1920s', label: '1920s', text: '1920s period: black-and-white silent-film look, flicker; the existing clothes and setting in 1920s style' },
  { id: '1940s', label: '1940s', text: '1940s period: black-and-white film noir contrast; the existing clothes and setting in 1940s style' },
  { id: '1950s', label: '1950s', text: '1950s period: saturated Technicolor color; the existing clothes and setting in 1950s style' },
  { id: '1960s', label: '1960s', text: '1960s period: soft pastel film color; the existing clothes and setting in 1960s style' },
  { id: '1970s', label: '1970s', text: '1970s period: warm faded film color; the existing clothes and setting in 1970s style' },
  { id: '1980s', label: '1980s', text: '1980s period: punchy saturated color; the existing clothes and setting in 1980s style' },
  { id: '1990s', label: '1990s', text: '1990s period: slightly muted film color; the existing clothes and setting in 1990s style' },
  { id: '2000s', label: '2000s', text: '2000s period: digital-era color; the existing clothes and setting in 2000s style' },
  { id: 'today', label: 'Today', text: 'present day: the existing clothes and setting in a contemporary style' },
  { id: 'near-future', label: 'Near future', text: 'near-future: the existing setting and objects with a sleek, subtle sci-fi design' },
];

export const LIGHTS = [
  { id: 'natural', label: 'Natural daylight', text: 'soft natural daylight' },
  { id: 'golden-hour', label: 'Golden hour', text: 'warm low golden-hour sunlight, long shadows, glowing rim light' },
  { id: 'blue-hour', label: 'Blue hour', text: 'cool blue-hour twilight, soft ambient light' },
  { id: 'overcast', label: 'Overcast soft', text: 'flat soft overcast light, gentle shadows' },
  { id: 'hard-sun', label: 'Hard midday sun', text: 'hard midday sun, crisp dark shadows, high contrast' },
  { id: 'low-key', label: 'Low-key', text: 'low-key chiaroscuro lighting: one hard key from the side, deep shadows' },
  { id: 'high-key', label: 'High-key', text: 'bright high-key lighting, minimal shadows' },
  { id: 'neon', label: 'Neon night', text: 'night lit by colored neon light: magenta and cyan light on the existing faces and surfaces' },
  { id: 'practical', label: 'Warm practicals', text: 'warm light from the scene\'s own lamps, cozy pools of light' },
  { id: 'moonlight', label: 'Moonlight', text: 'cool blue moonlight, dark night scene' },
  { id: 'backlit', label: 'Backlit / silhouette', text: 'strong backlight, silhouette with glowing rim' },
  { id: 'studio', label: 'Studio softbox', text: 'clean, soft studio-style key light with soft fill' },
];

// Colour palette and genre (redesign 01, Look panel). Left on Auto, the model decides.
export const PALETTES = [
  { id: 'teal-orange', label: 'Teal and orange', text: 'teal-and-orange color grade, warm skin against cool shadows' },
  { id: 'warm-film', label: 'Warm film', text: 'warm analog film color, soft amber tones' },
  { id: 'noir', label: 'Noir', text: 'black-and-white noir grade, deep blacks, hard contrast' },
  { id: 'neon-night', label: 'Neon night', text: 'saturated neon palette: magenta and cyan tones' },
  { id: 'pastel', label: 'Pastel', text: 'soft pastel palette, light airy colors, low contrast' },
  { id: 'bleach-bypass', label: 'Bleach bypass', text: 'bleach-bypass look, desaturated colors, silvery high contrast' },
  { id: 'natural', label: 'Natural', text: 'natural true-to-life colors, neutral grade' },
];
export const GENRES = [
  { id: 'drama', label: 'Drama', text: 'grounded dramatic film tone, intimate and emotional' },
  { id: 'thriller', label: 'Thriller', text: 'tense thriller tone, suspenseful and moody' },
  { id: 'commercial', label: 'Commercial', text: 'polished commercial look, clean and aspirational' },
  { id: 'documentary', label: 'Documentary', text: 'observational documentary feel, natural and unstaged' },
  { id: 'music-video', label: 'Music video', text: 'stylized music-video look, bold and rhythmic' },
];

// Camera moves for video, written the way video models understand them.
export const MOVES = [
  { id: 'static', label: 'Static', text: 'static locked-off camera, no camera movement' },
  { id: 'dolly-in', label: 'Dolly in', text: 'slow dolly-in toward the subject' },
  { id: 'dolly-out', label: 'Dolly out', text: 'slow dolly-out away from the subject, revealing the surroundings' },
  { id: 'push-in', label: 'Push in (fast)', text: 'fast push-in on the subject' },
  { id: 'pan-left', label: 'Pan left', text: 'smooth pan to the left' },
  { id: 'pan-right', label: 'Pan right', text: 'smooth pan to the right' },
  { id: 'tilt-up', label: 'Tilt up', text: 'slow tilt up' },
  { id: 'tilt-down', label: 'Tilt down', text: 'slow tilt down' },
  { id: 'truck-left', label: 'Truck left', text: 'camera trucks left alongside the subject' },
  { id: 'truck-right', label: 'Truck right', text: 'camera trucks right alongside the subject' },
  { id: 'orbit', label: 'Orbit', text: 'camera orbits around the subject in a smooth arc' },
  { id: 'crane-up', label: 'Crane up', text: 'crane shot rising up and over the scene' },
  { id: 'crane-down', label: 'Crane down', text: 'crane shot descending toward the subject' },
  { id: 'tracking', label: 'Tracking', text: 'tracking shot following the subject' },
  // Dreamina handheld-tracking-shot (4.12): the shake needs a visible cause and no "subtle", or the model
  // smooths it out. No footsteps or following invented, no ban on other moves (Codex x81). Untested.
  { id: 'handheld', label: 'Handheld', text: 'handheld camera held by an operator: the frame shifts and bobs slightly all the time and briefly lags behind any movement in front of it, never gimbal-smooth' },
  { id: 'drone', label: 'Drone / FPV', text: 'aerial drone shot flying over the scene' },
  { id: 'zoom-in', label: 'Zoom in', text: 'slow optical zoom in' },
  // Two operations at once (Dreamina hitchcock-dolly-zoom, Codex x80); the name alone is not enough. Untested.
  { id: 'dolly-zoom', label: 'Dolly zoom', text: 'dolly zoom (vertigo effect): the camera travels along its axis while zooming the opposite way, so the subject stays the same size while the distance to the background visibly changes' },
];

export const DEFAULT_LOOK = { camera: 'modern', lens: 'clean', focal: 35, aperture: 'f/4' };

// Names used before 18.11 (saved settings, storyboards, history) → today's ids.
const LEGACY_CAMERA = {
  'Modular 8K Digital': 'digital', 'Full-Frame Cine Digital': 'digital', 'Studio Digital S35': 'digital',
  'Grand Format 70mm Film': 'imax-70', 'Classic 16mm Film': 'film-16', 'Premium Large Format Digital': 'large-format',
};
const LEGACY_LENS = {
  'Premium Modern Prime': 'clean', 'Clinical Sharp Prime': 'clean', 'Classic Anamorphic': 'anamorphic', 'Compact Anamorphic': 'anamorphic',
  '70s Cinema Prime': 'vintage-prime', 'Warm Cinema Prime': 'vintage-prime', 'Vintage Prime': 'vintage-prime', 'Swirl Bokeh Portrait': 'petzval',
  'Halation Diffusion': 'clean', 'Creative Tilt Lens': 'tilt-shift', 'Extreme Macro': 'macro',
};
const LEGACY_FOCAL = { 8: 12, 14: 16 };

const byId = (list, id) => list.find((x) => x.id === id) || null;
const nearestFocal = (n) => FOCALS.reduce((best, f) => (Math.abs(f.mm - n) < Math.abs(best.mm - n) ? f : best), FOCALS[0]).mm;

// A look from the browser (or a saved one), made safe: known ids only.
// "film-35 (Classic film grain)" → "film-35": text models sometimes copy the description.
const idOf = (v) => (typeof v === 'string' ? v.replace(/\s*\(.*\)\s*$/, '').trim() : v);

export function cleanLook(input) {
  if (!input || typeof input !== 'object') return null;
  const raw = { ...input, camera: idOf(input.camera), lens: idOf(input.lens), era: idOf(input.era), light: idOf(input.light), move: idOf(input.move), filter: idOf(input.filter) };
  const camera = byId(CAMERAS, raw.camera)?.id || LEGACY_CAMERA[raw.camera] || null;
  const lens = byId(LENSES, raw.lens)?.id || LEGACY_LENS[raw.lens] || null;
  let focal = Number(String(raw.focal ?? '').replace(/mm$/i, ''));
  focal = Number.isFinite(focal) && focal > 0 ? nearestFocal(LEGACY_FOCAL[focal] || focal) : null;
  const aperture = APERTURES.find((a) => a.f === raw.aperture)?.f || null;
  const filter = byId(FILTERS, raw.filter)?.id || (raw.lens === 'Halation Diffusion' ? 'diffusion' : null);
  const out = {
    on: raw.on !== false && Boolean(camera || lens || focal || aperture),
    camera, lens, focal, aperture, filter,
    era: byId(ERAS, raw.era)?.id || null,
    light: byId(LIGHTS, raw.light)?.id || null,
    palette: byId(PALETTES, idOf(raw.palette))?.id || null,
    genre: byId(GENRES, idOf(raw.genre))?.id || null,
    move: byId(MOVES, raw.move)?.id || null,
    // Shot size for FRAMING (block mode): a Shot size setting or the storyboard's; else from the focal.
    shot: shotOf(idOf(raw.shot)),
    // Person / object / not set, decided by the studio (docs/ux/51 §3). Missing (older clients, Director):
    // the person wording as before.
    subject: SUBJECTS.includes(raw.subject) ? raw.subject : null,
    // Lens options of the server pass (UI to come, docs/ux/ui-backlog-look.md B7–B8): set only when on.
    ...(raw.coverage === true ? { coverage: true } : {}),
    ...(raw.thorium === true ? { thorium: true } : {}),
    // Digital noise kind for Modern (UI to come, docs/ux/ui-backlog-look.md B9): set only when ARRI.
    ...(raw.noise === 'arri' ? { noise: 'arri' } : {}),
  };
  return out.on || out.filter || out.era || out.light || out.palette || out.genre || out.move || out.shot ? out : null;
}

// "Unusual" combinations: not an error — advice (it may look great or odd).
// Each piece names the block it is about (package 04, §2.5: an amber dot on that
// block, the text inside its panel): camera or move.
export function lookAdvice(look, { kind = 'video', aspect = null, size = null } = {}) {
  const l = look || {};
  const out = [];
  const add = (block, h) => out.push({ block, text: `${h} Not typical in real shooting — the result can be great or odd. Experiment!` });
  const lens = byId(LENSES, l.lens);
  const camera = byId(CAMERAS, l.camera);
  const ap = APERTURES.find((a) => a.f === l.aperture);
  if (l.on !== false && lens?.focal && l.focal && (l.focal < lens.focal[0] || l.focal > lens.focal[1])) {
    add('camera', `${lens.label} lenses are usually ${lens.focal[0]}–${lens.focal[1]} mm.`);
  }
  if (l.on !== false && lens?.maxAperture && ap && ap.n > lens.maxAperture) add('camera', `${lens.label} swirl shows only wide open (f/${lens.maxAperture} or wider).`);
  if (l.on !== false && lens?.id === 'macro' && ap && ap.n < 5.6) add('camera', 'Real macro is shot at f/8–f/16 — wide open only a sliver is sharp.');
  if (l.on !== false && camera?.sensor === 'small' && ap && ap.n <= 2) add('camera', `${camera.label} rarely gives strong background blur, even at ${ap.f}.`);
  if (l.on !== false && l.focal && l.focal <= 16 && /close-up/.test(String(size || ''))) add('camera', 'Very wide lenses distort faces in close-ups.');
  if (l.on !== false && lens?.wide && /^9:16|^3:4|^4:5/.test(String(aspect || ''))) add('camera', 'Anamorphic is a widescreen look; a vertical frame crops it.');
  if (kind === 'video' && l.move === 'zoom-in' && byId(LENSES, l.lens) && !['vintage-zoom'].includes(l.lens) && l.on !== false) add('move', 'Prime lenses can’t zoom — the model may treat it as a push-in.');
  return out;
}
export function lookHints(look, opts = {}) {
  return lookAdvice(look, opts).map((a) => a.text);
}

// Data the studio needs to draw the controls (labels and ranges, no prompt words).
// `framing`: some model's memo turns FRAMING on (block mode); only then the panel shows
// "85mm → head and shoulders" (held until the place-anchor question is answered, docs/ux/45).
export function lookForClient({ framing = false } = {}) {
  const pick = (list, keys) => list.map((x) => Object.fromEntries(keys.filter((k) => x[k] !== undefined).map((k) => [k, x[k]])));
  return {
    cameras: pick(CAMERAS.filter((c) => !c.hidden), ['id', 'label', 'note', 'sensor', 'texture']),
    lenses: pick(LENSES, ['id', 'label', 'note', 'focal', 'maxAperture', 'wide']),
    filters: pick(FILTERS, ['id', 'label', 'note']),
    focals: FOCALS.map((f) => f.mm),
    // "85 mm → head and shoulders" in the Look panel (block mode, doc 44 §C).
    focalShots: framing ? Object.fromEntries(Object.entries(FOCAL_SHOT).map(([mm, id]) => [mm, SHOTS.find((x) => x.id === id).label])) : {},
    focalObjects: framing ? Object.fromEntries(Object.entries(FOCAL_OBJECT).map(([mm, id]) => [mm, OBJECT_SHOTS.find((x) => x.id === id).label])) : {},
    // The stopgap word lists (src/subject-words.js), so the studio decides with the same lists.
    subjectWords: { person: PERSON_WORDS, object: OBJECT_WORDS },
    apertures: APERTURES.map((a) => a.f),
    eras: pick(ERAS, ['id', 'label']),
    lights: pick(LIGHTS, ['id', 'label']),
    palettes: pick(PALETTES, ['id', 'label']),
    genres: pick(GENRES, ['id', 'label']),
    moves: pick(MOVES, ['id', 'label']),
    defaults: DEFAULT_LOOK,
  };
}

// The words: lens, focal, aperture, filter (the camera itself has its own words,
// cameraLines below), move, light, era. `framed` (a video from a start frame):
// no lens, focal, aperture or filter words at all (§4, rule 1).
const CLOSER = new Set(['dolly-in', 'push-in', 'zoom-in']);
function words(look, kind, { framed = false, family = null } = {}) {
  const lens = byId(LENSES, look.lens);
  const focal = FOCALS.find((f) => f.mm === look.focal);
  const ap = APERTURES.find((a) => a.f === look.aperture);
  const filter = byId(FILTERS, look.filter);
  const cam = look.on && !framed ? [
    lens ? lens.text : '',
    focal ? `${focal.mm}mm (${focal.text})` : '',
    ap ? `${ap.f} (${ap.text})` : '',
  ].filter(Boolean) : [];
  if (filter && !framed) cam.push(filter.text);
  // Kling from a start frame: "push-in" alone moves far too much (§7).
  let move = kind === 'video' ? byId(MOVES, look.move)?.text || '' : '';
  if (move && framed && family === 'kling' && CLOSER.has(look.move)) move = 'very slight slow move closer';
  return {
    camera: cam.join(', '),
    move,
    light: byId(LIGHTS, look.light)?.text || '',
    palette: byId(PALETTES, look.palette)?.text || '',
    genre: byId(GENRES, look.genre)?.text || '',
    era: byId(ERAS, look.era)?.text || '',
  };
}

// The camera's own words, in the model's template (§7), when there is no start frame.
// → { lead, lines: [[label, text]], header: [label, text], sentence }:
//   lead      a sentence right after Wan's "Generate single shot." (else first);
//   lines     "Label: text" lines (Kling Visual style / Camera tone, Wan Style);
//   header    Seedance's "[Overall style] …" block;
//   sentence  any other model: one sentence where its camera words go.
// Seedance camera words (optics round 1): "widescreen" only for a landscape ratio (Codex x78).
const seedShot = (c, ratio) => {
  if (!c.seedanceShot) return c.shot;
  const [w, h] = String(ratio || '16:9').split(':').map(Number);
  return c.seedanceShot.replace('{wide}', w > h ? ', filmed in widescreen' : '');
};
const fillLine = (ratio, corners) => `The picture fills the whole ${/^\d+(\.\d+)?:\d+(\.\d+)?$/.test(String(ratio || '')) ? `${ratio} ` : ''}frame edge to edge, no black bars, no border${corners ? ', no pillarbox or letterbox, square corners' : ''}.`;
const dot = (t) => (t ? `${cap(t.replace(/[.\s]+$/, ''))}.` : '');
export function cameraLines(look, { kind = 'video', family = null, ratio = null } = {}) {
  const c = look && look.on !== false ? cameraOf(look.camera) : null;
  if (!c?.shot) return null;
  const keep = c.keep ? dot(c.keep) : '';
  // Phone in a video: the handheld behaviour and "no device in the picture" go with the look (§7).
  const extra = kind === 'video' && c.behaviour ? dot(c.behaviour) : '';
  if (kind === 'video' && family === 'kling') {
    if (c.kling) return { lines: [['Visual style', [c.kling.replace('{orient}', String(ratio) === '16:9' ? 'horizontal ' : ''), extra, dot(c.klingOnly)].filter(Boolean).join(' ')]] };
    if (c.toneOnly) return { lines: [['Camera tone', dot(c.look)]] };
    return { lines: [['Visual style', dot(c.shot)], ['Camera tone', [dot(c.look), keep].filter(Boolean).join(' ')]] };
  }
  if (kind === 'video' && family === 'seedance') return { header: ['[Overall style]', [dot(seedShot(c, ratio)), dot(c.look), extra, keep, fillLine(ratio, true)].filter(Boolean).join(' ')] };
  if (kind === 'video' && family === 'wan') return { lead: dot(c.shot), lines: [['Style', [dot(c.look), extra, keep, fillLine(ratio, false)].filter(Boolean).join(' ')]] };
  return { sentence: [dot(`${c.shot}: ${c.look}`), extra, keep].filter(Boolean).join(' ') };
}

// Where the look goes, per model (from its memo, see prompt-memos frontmatter
// "look"): "start" — a cinematography sentence first (Veo, Luma Ray guides);
// "blocks" — into the model's labeled blocks (Seedance Camera/Style, H3 Look…);
// otherwise "end" — appended (Kling, Wan prose, image models).
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const sentence = (s) => (s ? `${cap(s.replace(/[.\s]+$/, ''))}.` : '');

// Appends `text` to an existing "Label:" line, or adds that line at the end.
function intoBlock(prompt, label, text) {
  if (!text) return prompt;
  const re = new RegExp(`^(\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:)(.*)$`, 'im');
  if (re.test(prompt)) return prompt.replace(re, (_, head, rest) => `${head}${rest.replace(/[.\s]*$/, '')}${rest.trim() ? '; ' : ' '}${text}.`);
  return `${prompt.replace(/\s+$/, '')}${prompt.trim() ? '\n' : ''}${label}: ${text}.`;
}

// ── Re-shoot a frame with the chosen camera (handoff 17, §5) ─────────────────
// One picture in, the same scene out, through the chosen camera, lens and aperture.
// Lens and aperture: only the wording tested in the re-shoot round, and only when
// that lens or aperture is chosen (the controls themselves are unchanged).
// Never dust, scratches, hairs, light leaks, tracking bands or timestamps: the video
// model turns them into real objects; the filter adds them (§5, hard rule).
const RESHOOT_LENS = { anamorphic: true, 'vintage-anamorphic': true };
// Only lights the picture has (Codex x94): no flare or oval without a light in the source picture.
const RESHOOT_ANAMORPHIC = 'Where the picture has small bright lights, long thin horizontal blue lens flares stretch sideways from them, never across faces; any out-of-focus lights already in the background become vertical ovals';
// Phone (§5.1): not a re-shoot — the frame is shrunk to 70 % on a grey canvas (canvas.js) and the
// image model fills the grey around it. The prompt is the same for every scene; only the ratio changes.
// Lens and aperture are ignored here: the extension keeps the look of the source.
export const CANVAS_SCALE = 0.7;
export function canvasPrompt({ ratio = null, ref = '@img1' } = {}) {
  const shape = /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(String(ratio || '')) ? `${ratio} ` : '';
  return `${ref} is a photo placed in the middle of a larger plain grey canvas. Fill the grey area by extending the photo outward so the result is one seamless photo of the same place seen from further back, with more of the scene visible on all four sides. Do not change the photo in the middle: everything in it stays exactly as it is, at the same size and position. No grey left, no visible seam, no frame or border. Same light, colours and sharpness everywhere. The picture fills the whole ${shape}frame.`;
}
export const isCanvasCamera = (look) => look?.on !== false && cameraOf(look?.camera)?.id === 'phone';

export function reshootPrompt(look, { ratio = null, ref = '@img1', subject = null } = {}) {
  if (isCanvasCamera(look)) return canvasPrompt({ ratio, ref });
  const c = look && look.on !== false ? cameraOf(look.camera) : null;
  const ap = APERTURES.find((a) => a.f === look?.aperture);
  const lens = look?.on !== false && RESHOOT_LENS[look?.lens];
  const camera = [c?.reshoot?.camera, lens ? 'through an anamorphic lens' : ''].filter(Boolean).join(' ');
  const looks = [c?.reshoot?.look, lens ? RESHOOT_ANAMORPHIC : '',
    look?.on !== false && ap && ap.n <= 2.8 ? 'Shallow depth of field, the background softly blurred' : '',
    look?.on !== false && ap && ap.n >= 8 ? 'Everything is sharp from the nearest object to the far background; no background blur at all' : ''].filter(Boolean);
  if (!camera && !looks.length) return null;
  const same = subject ? `the same ${subject}` : 'everything in the picture stays the same: its subjects, clothes, objects and place';
  const shape = /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(String(ratio || '')) ? `${ratio} ` : '';
  return `Re-shoot the scene in ${ref}${camera ? ` ${camera}` : ''}: ${same}, same moment and pose. ${looks.map(dot).join(' ')} The picture fills the whole ${shape}frame, no black bars, no border.`;
}

// opts.framed: a video made from a start frame (§4): no camera, lens or aperture
// words; KEEP_FRAME instead. opts.ratio: the ratio sent (for the fill-frame line).
export function renderLook(prompt, look, { kind = 'video', memo = null, framed = false, ratio = null, keepFirstLine = false, directed = false, placeTag = null } = {}) {
  const raw = String(prompt ?? '');
  if (!look) return raw;
  // The place's reference: from the roles (the caller), else guessed from the text.
  placeTag = placeTag || placeTagOf(raw);
  const family = memo?.id || null;
  const fromFrame = kind === 'video' && framed;
  const w = words(look, kind, { framed: fromFrame, family });
  const camText = fromFrame ? null : cameraLines(look, { kind, family, ratio });
  // Any look with a start frame (camera, lens, move, light…): the frame decides the picture.
  const keepLine = fromFrame ? KEEP_FRAME : '';
  // Phone from a start frame (doc 42, answer 1): only the handheld behaviour line, no look
  // words. It describes motion; without it the clip stands still like a tripod shot.
  const cam = look.on !== false ? cameraOf(look.camera) : null;
  const motionLine = fromFrame && cam?.behaviour ? dot(cam.behaviour) : '';
  const parts = [w.camera, w.move, w.light, w.palette, w.genre, w.era, keepLine, camText, look.shot];
  if (!parts.some(Boolean)) return raw;
  const camOne = camText ? [camText.lead, camText.header?.[1], ...(camText.lines || []).map(([, t]) => t), camText.sentence].filter(Boolean).join(' ') : '';

  const rule = memo?.look || {};
  // A JSON prompt stays JSON: the look goes into the model's own keys (its
  // camera / style blocks, any letter case), added to what is already there.
  const text = raw.trim();
  if (/^[{[]/.test(text)) {
    try {
      const value = JSON.parse(text);
      if (Array.isArray(value) || !value || typeof value !== 'object') return raw; // a list has no place for keys
      const out = { ...value };
      const labeledJson = rule.place === 'labeled' && kind === 'video';
      const put = (name, t) => {
        if (!t) return;
        const k = Object.keys(out).find((x) => x.toLowerCase() === name.toLowerCase());
        if (k === undefined) out[name.toLowerCase()] = t;
        else if (typeof out[k] === 'string') out[k] = out[k].trim() ? `${out[k].trim().replace(/[.;,\s]+$/, '')}; ${t}` : t;
        else if (Array.isArray(out[k])) out[k] = [...out[k], t];
        else if (out[k] && typeof out[k] === 'object') out[k] = { ...out[k], look: [out[k].look, t].filter((x) => typeof x === 'string' && x).join('; ') };
        else out[k] = t;
      };
      // Block mode (Kling, Seedance): the same blocks as for plain text, as keys; no "lens", no mm.
      if (labeledJson) {
        const blocks = lookBlocks(look, { family, framing: rule.framing, framed: fromFrame, ratio, words: w, motionLine });
        const hasFraming = Object.keys(out).some((x) => x.toLowerCase() === 'framing');
        // Their own framing or camera: the "hold the close framing" line could contradict it.
        const hasCamera = Object.keys(value).some((x) => x.toLowerCase() === 'camera');
        if ((hasFraming || hasCamera) && blocks.CAMERA) blocks.CAMERA = blocks.CAMERA.replace(HOLD_CLOSE, '').replace(/\s{2,}/g, ' ').trim();
        // Their own framing: our face close-up's eye line was for our framing (Codex x81).
        if (hasFraming && blocks.FOCUS) blocks.FOCUS = blocks.FOCUS.replace(EYES_SHARP, '').replace(/\s{2,}/g, ' ').trim();
        // Their framing key names a size without its edges: the edges join it (6.12); the focus parts only where missing.
        const fKey = Object.keys(out).find((x) => x.toLowerCase() === 'framing');
        let edges = null;
        if (fKey && typeof out[fKey] === 'string' && rule.framing) {
          edges = framingEdges(out[fKey], look, family);
          if (edges?.swap) out[fKey] = out[fKey].replace(edges.swap.from, edges.swap.to);
          if (edges?.text) out[fKey] = `${out[fKey].trim().replace(/[.;,\s]+$/, '')}. ${edges.text}`;
        }
        if (directed === 'map') delete blocks.FOCUS;
        if (blocks.FOCUS && family === 'seedance' && (directed || fKey)) {
          const zone = [fKey && out[fKey], ...Object.entries(out).filter(([k]) => /^(scene|focus)$/i.test(k)).map(([, v]) => v)].filter((v) => typeof v === 'string').join(' ');
          blocks.FOCUS = missingFocus(text, look, { placeTag, zone, shot: edges?.shot || shotFromText(`Framing: ${fKey ? out[fKey] : ''}`) || null }) || undefined;
        }
        for (const label of BLOCK_ORDER) if (blocks[label] && !(label === 'FRAMING' && hasFraming)) put(label.toLowerCase(), blocks[label]);
        // Phone from a start frame (docs/ux/46 §7): a new camera key goes first, before the user's keys.
        const camKey = Object.keys(out).find((x) => x.toLowerCase() === 'camera');
        if (fromFrame && blocks.CAMERA?.startsWith('Handheld.') && camKey && !Object.keys(value).some((x) => x.toLowerCase() === 'camera')) {
          const { [camKey]: cam, ...rest } = out;
          // The frames key the studio wrote (Seedance 2.5 frames inside the references) stays first.
          if (keepFirstLine && typeof rest.frames === 'string') { const { frames, ...others } = rest; return JSON.stringify({ frames, [camKey]: cam, ...others }, null, 2); }
          return JSON.stringify({ [camKey]: cam, ...rest }, null, 2);
        }
        return JSON.stringify(out, null, 2);
      }
      if (rule.camera) put(rule.camera, [camOne, w.camera, w.move].filter(Boolean).join(', '));
      else { put('camera', [camOne, w.camera].filter(Boolean).join(' ')); put('camera_movement', w.move); }
      if (rule.style) put(rule.style, [w.light, w.palette, w.genre, w.era].filter(Boolean).join(', '));
      else { put('lighting', w.light); put('color', w.palette); put('genre', w.genre); put('era', w.era); }
      put(rule.camera || 'camera_movement', motionLine);
      put('keep', keepLine);
      return JSON.stringify(out, null, 2);
    } catch { /* not JSON after all: plain text */ }
  }

  // Block mode (Kling, Seedance): the user's text as it is, the look in labelled blocks below.
  if (rule.place === 'labeled' && kind === 'video') return labeledLook(text, look, { family, framing: rule.framing, framed: fromFrame, ratio, words: w, motionLine, keepFirstLine, directed, placeTag });

  let out = camText ? placeCamera(text, camText) : text;
  // Any other model: the camera's sentence goes where its camera words go, before the lens and move.
  out = placeRest(out, w, rule, camText?.sentence || '');
  if (motionLine) out = `${out.replace(/\s+$/, '')}${out.trim() ? '\n' : ''}${motionLine}`;
  if (keepLine) out = `${out.replace(/\s+$/, '')}${out.trim() ? '\n' : ''}${keepLine}`;
  return out;
}

// The camera's own words (cameraLines) into the prompt.
function placeCamera(text, cam) {
  let out = text;
  if (cam.header) {
    const [label, t] = cam.header;
    const re = new RegExp(`^(\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(.*)$`, 'im');
    out = re.test(out) ? out.replace(re, (_, head, rest) => `${head}${rest.replace(/[.\s]*$/, '')}${rest.trim() ? '. ' : ' '}${t}`) : `${label} ${t}${out.trim() ? '\n' : ''}${out}`;
  }
  if (cam.lead) {
    // Wan (§7): "Generate single shot. <camera>." — a multi-shot prompt ("Shot 1 [0–3s]…") gets the camera first.
    const re = /(generate single shot\.)/i;
    if (re.test(out)) out = out.replace(re, `$1 ${cam.lead}`);
    else if (/\bshot\s*\d/i.test(out)) out = `${cam.lead}${out.trim() ? ' ' : ''}${out}`;
    else out = `Generate single shot. ${cam.lead}${out.trim() ? ' ' : ''}${out}`;
  }
  for (const [label, t] of cam.lines || []) out = intoBlock(out, label, t.replace(/\.$/, ''));
  return out;
}

const hasLabel = (text, label) => Boolean(label) && new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`, 'im').test(text);

// Lens, focal, aperture, filter, move, light, palette, genre and era, as before.
function placeRest(text, w, rule, camSentence = '') {
  if (![camSentence, w.camera, w.move, w.light, w.palette, w.genre, w.era].some(Boolean)) return text;
  // A prompt already written in the model's labeled blocks (e.g. by "Adapt to
  // model"): the look joins those blocks, whatever the model's usual place.
  if (rule.place === 'blocks' || hasLabel(text, rule.camera) || hasLabel(text, rule.style)) {
    const camLabel = rule.camera || 'Camera';
    const styleLabel = rule.style || camLabel;
    let out = text;
    out = intoBlock(out, camLabel, [camSentence.replace(/\.$/, ''), [w.camera, w.move].filter(Boolean).join(', ')].filter(Boolean).join('; '));
    out = intoBlock(out, styleLabel, [w.light, w.palette, w.genre, w.era].filter(Boolean).join(', '));
    return out;
  }
  const cameraSentence = [camSentence, sentence([w.camera, w.move].filter(Boolean).join(', '))].filter(Boolean).join(' ');
  const styleSentence = [sentence(w.light && `lighting: ${w.light}`), sentence(w.palette && `color: ${w.palette}`), sentence(w.genre), sentence(w.era)].filter(Boolean).join(' ');
  const body = text ? (/[.!?"')\]]$/.test(text) ? text : `${text.replace(/[,;:\s]+$/, '')}.`) : '';
  if (rule.place === 'start') return [cameraSentence, body, styleSentence].filter(Boolean).join(' ');
  return [body, cameraSentence, styleSentence].filter(Boolean).join(' ');
}

// ── Block mode (docs/ux/43 §3, 44 §C) ─────────────────────────────────────────
// Kling and Seedance: the user's paragraph stays as it is; the look goes below it in
// labelled blocks, in this order. A block the prompt already has (a line starting with
// the label in capitals, or the label and a colon) gets the words added to it instead.
// Never a mm value or the word "lens" in our words (doc 42, answer 3): film gauges
// ("35mm film") name the camera, not a focal length, and stay.
export const BLOCK_ORDER = ['FRAMING', 'FOCUS', 'CAMERA', 'STYLE', 'TECH'];
// A start frame (§4): the frame decides the picture; keep it, without the word "lens".
export const KEEP_FRAME_BLOCKS = 'Keep the focus, colour and image texture of the first frame unchanged for the whole clip.';
function noLens(t) {
  return String(t || '')
    .replace(/\b(wide-angle phone) lens\b/gi, '$1 camera')
    .replace(/\s+with a spherical cinema lens\b/gi, '')
    .replace(/\blens flares?\b/gi, (m) => m.replace(/lens /i, ''))
    .replace(/\b\d+\s?mm\s+(?:lens|focal length)\b/gi, '')
    .replace(/\blens(es)?\b/gi, 'camera')
    .replace(/\s{2,}/g, ' ').trim();
}
const join = (...xs) => xs.map((x) => dot(x)).filter(Boolean).join(' ');

export function lookBlocks(look, { family = null, framing = false, framed = false, ratio = null, words: w = null, motionLine = '', userText = '', placeTag = null } = {}) {
  const b = Object.fromEntries(BLOCK_ORDER.map((k) => [k, []]));
  const on = look.on !== false;
  const cam = on ? cameraOf(look.camera) : null;
  if (framed) {
    // Only the move, the Phone line and the keep line (doc 43 §3.5). Phone (docs/ux/46 §7, Denis's
    // pick P1 from stage 17): what is seen in the picture, as a CAMERA block placed first.
    b.CAMERA.push(motionLine ? PHONE_FROM_FRAME : '', w?.move);
    b.TECH.push(KEEP_FRAME_BLOCKS);
  } else {
    // The focal default follows the subject (docs/ux/51 §3): person wording, object wording, or none.
    const subject = look.subject || 'person';
    const shot = look.shot || (on && look.focal && subject === 'person' ? FOCAL_SHOT[look.focal] : null);
    const objShot = !look.shot && on && look.focal && subject === 'object' ? FOCAL_OBJECT[look.focal] : null;
    if (framing && shot) b.FRAMING.push(shotFraming(shot, family));
    if (framing && objShot) b.FRAMING.push(OBJECT_SHOTS.find((x) => x.id === objShot)?.framing);
    // Perspective (lexicon v1) rides in FRAMING, so the user's own FRAMING replaces it, and only when the
    // shot size comes from the focal length too: an explicit shot size can contradict it (Codex x81).
    if (framing && family === 'seedance' && on && look.focal && !look.shot) b.FRAMING.push(SEEDANCE_PERSPECTIVE[perspectiveOf(look.focal)]);
    // Close shots (docs/ux/46 §9, stages 21–22): Kling otherwise pulls back during the clip (T4a: −44 %).
    // Not with a camera move: it would contradict it.
    const close = shot === 'face' || shot === 'head-shoulders' || CLOSE_OBJECT.has(objShot);
    if (framing && close && (!look.move || look.move === 'static')) b.CAMERA.push(HOLD_CLOSE);
    const ap = on ? APERTURES.find((a) => a.f === look.aperture) : null;
    if (ap && family === 'seedance') {
      // Seedance: the blur the optics give for this frame (5.12), not one phrase per f-number. The model gives less
      // blur than the words ask (5.12, 10 clips): a soft or strong background is asked one step stronger (modelLevel).
      // The distance only when the focal length was chosen (it is what sets it).
      const fp = focusParts(look, { userText, shot, placeTag });
      b.FOCUS.push(fp.dist, fp.text, fp.shape, fp.place);
    } else if (ap) { const st = FOCUS_STEPS.find((s) => ap.n <= s.max); b.FOCUS.push(st.noLights && !sceneHasLights(userText) ? st.noLights : st.text); }
    if (family === 'seedance' && on && shot === 'face') b.FOCUS.push(EYES_SHARP);
    // Seedance drifts in angle and shot size between runs where Higgsfield holds the frame the prompt
    // asks for (optics round 1, 4.12): the frame the prompt gives stays, whatever the look adds.
    // With a camera move the move changes the frame: only the start frame is held. Added below, only
    // when the look adds something else (Codex x78).
    const hold = family === 'seedance' && on ? (look.move && look.move !== 'static' ? HOLD_PROMPT_START : `${HOLD_PROMPT_FRAME}${handsAction(userText) ? ` ${HANDS_ANCHOR}` : ''}`) : null;
    b.CAMERA.push(w?.move);
    if (cam?.behaviour) b.CAMERA.push(cam.behaviour);
    if (cam?.shot) {
      if (family === 'kling' && cam.kling) b.TECH.push(cam.kling.replace('{orient}', String(ratio) === '16:9' ? 'horizontal ' : ''), cam.klingOnly);
      else if (family === 'kling' && cam.toneOnly) b.STYLE.push(cam.look);
      else {
        b.TECH.push(family === 'seedance' ? seedShot(cam, ratio) : cam.shot);
        b.STYLE.push(cam.look, cam.keep);
      }
      if (family === 'seedance') b.TECH.push(fillLine(ratio, true));
    }
    const lens = on ? byId(LENSES, look.lens) : null;
    const filter = byId(FILTERS, look.filter);
    const barrel = family === 'seedance' && cam && lens && BARREL_PAIRS[cam.id]?.includes(lens.id) ? SEEDANCE_BARREL : null;
    const faces = family === 'seedance' && lens?.id === 'fisheye' ? FISHEYE_FACES : null;
    b.STYLE.push(lens?.effect, faces, barrel, filter?.effect || filter?.text, w?.light, w?.palette, w?.genre, w?.era);
    if (hold && Object.values(b).some((xs) => xs.some(Boolean))) b.CAMERA.unshift(hold);
  }
  return Object.fromEntries(Object.entries(b).map(([k, xs]) => [k, noLens(join(...xs.filter(Boolean)))]).filter(([, t]) => t));
}

// Phone from a start frame (docs/ux/46 §7). Stage 17: a CAMERA block at the start describing what is
// seen moved the picture 42 px over 4 s (light shake, jitter 0.5 px RMS); the line at the end, 5 px.
// The tested P1 also named where the person stands and a drift to the right; this general form is untested.
export const PHONE_FROM_FRAME = 'Handheld. The video is filmed on a phone held in one hand. The whole picture shakes slightly all the time: small quick jitters up, down, left and right. The frame is never still, and the horizon tilts a little to the left and to the right. No phone or other device is visible in the picture.';

function labeledLook(text, look, opts) {
  const blocks = lookBlocks(look, { ...opts, userText: text });
  // A prompt written from a resolved shot map (shot-map.js) already carries the focus of every layer and its target:
  // the engine's subject-and-background focus words would contradict it (Codex x101 §4.4).
  if (opts.directed === 'map') delete blocks.FOCUS;
  // Auto-direct wrote the optics with the scene's own objects (5.12). The engine no longer drops its focus words
  // wholesale (6.12): below, each part is added only when the prompt does not already say it.
  let out = String(text || '').replace(/\s+$/, '');
  const extra = [];
  // The user's own CAMERA block (e.g. "Slow dolly out"): our "never moves back" line could contradict it.
  if (blocks.CAMERA && intoLabeledBlock(out, 'CAMERA', '') !== null) blocks.CAMERA = blocks.CAMERA.replace(HOLD_CLOSE, '').replace(/\s{2,}/g, ' ').trim();
  // From a start frame with Phone: CAMERA goes first (before the user's text) unless the user has one.
  if (opts.framed && blocks.CAMERA?.startsWith('Handheld.') && intoLabeledBlock(out, 'CAMERA', '') === null) {
    // The frames line the studio wrote (Seedance 2.5 frames inside the references) stays first.
    const nl = out.indexOf('\n');
    const [lead, rest] = opts.keepFirstLine ? (nl < 0 ? [out, ''] : [out.slice(0, nl), out.slice(nl + 1).replace(/^\s+/, '')]) : ['', out];
    out = `${lead ? `${lead}\n\n` : ''}CAMERA ${blocks.CAMERA}${rest ? `\n\n${rest}` : ''}`;
    delete blocks.CAMERA;
  }
  for (const label of BLOCK_ORDER) {
    const t = blocks[label];
    // An empty FRAMING of ours still checks theirs: it may name a size without its edges, or lack the focus (6.12).
    const theirFraming = label === 'FRAMING' && opts.framing && intoLabeledBlock(out, label, '') !== null;
    if (!t && !theirFraming) continue;
    // The user's own FRAMING stays (two shot sizes in one block contradict each other), but the engine fills in what
    // it leaves out (6.12): the frame edges of the shot size and each missing part of the focus wording.
    if (label === 'FRAMING' && intoLabeledBlock(out, label, '') !== null) {
      const theirs = blockText(out, 'FRAMING');
      const edges = opts.framing ? framingEdges(theirs, look, opts.family) : null;
      if (edges?.swap) {
        // Anywhere in their framing block (it may run over several lines), first mention only.
        const lines = out.split('\n');
        const at = lines.findIndex((x) => /^\s*(?:framing\b|FRAMING\b)/i.test(x));
        for (let i = at; at >= 0 && i < lines.length; i += 1) {
          if (i > at && (!lines[i].trim() || /^\s*[A-Z]{3,}\b(?:\s|:|$)/.test(lines[i]) || BLOCK_NAME.test(lines[i]))) break;
          if (edges.swap.from.test(lines[i])) { lines[i] = lines[i].replace(edges.swap.from, edges.swap.to); out = lines.join('\n'); break; }
        }
      }
      if (edges?.text) out = intoLabeledBlock(out, label, edges.text);
      // Their framing, not ours: the "hold the close framing" and eye lines were for ours — unless ours now sets the frame.
      const ours = edges && !edges.nameOnly && (edges.shot === 'face' || edges.shot === 'head-shoulders');
      if (blocks.CAMERA && !ours) blocks.CAMERA = blocks.CAMERA.replace(HOLD_CLOSE, '').replace(/\s{2,}/g, ' ').trim();
      if (blocks.FOCUS && edges?.shot !== 'face') blocks.FOCUS = blocks.FOCUS.replace(EYES_SHARP, '').replace(/\s{2,}/g, ' ').trim();
      // Focus goes where the examples put it (5.12: Dreamina canvases, ByteDance, Higgsfield's guide): in the
      // shot's own framing line, next to the frame, never as a line after everything. Not if they wrote a FOCUS.
      if (blocks.FOCUS && opts.family === 'seedance' && intoLabeledBlock(out, 'FOCUS', '') === null) {
        const add = missingFocus(out, look, { shot: edges?.shot, placeTag: opts.placeTag, zone: `${blockText(out, 'FRAMING')} ${blockText(out, 'SCENE')}` });
        if (add) out = intoLabeledBlock(out, label, add);
        delete blocks.FOCUS;
      }
      continue;
    }
    // Our own FRAMING: the focus joins it (same reason) — only the parts the prompt (Auto-direct) does not say yet.
    if (label === 'FRAMING' && blocks.FOCUS && opts.family === 'seedance' && intoLabeledBlock(out, 'FOCUS', '') === null) {
      const add = opts.directed ? missingFocus(out, look, { placeTag: opts.placeTag, zone: blockText(out, 'SCENE') }) : blocks.FOCUS;
      blocks.FRAMING = add ? `${t} ${add}` : t;
      delete blocks.FOCUS;
      const merged0 = intoLabeledBlock(out, label, blocks.FRAMING);
      if (merged0 === null) extra.push(`${label} ${blocks.FRAMING}`);
      else out = merged0;
      continue;
    }
    // Their own FOCUS block, or an Auto-direct prompt: only the parts it does not say yet (Codex x90).
    if (label === 'FOCUS' && opts.family === 'seedance' && (opts.directed || intoLabeledBlock(out, 'FOCUS', '') !== null)) {
      const add = missingFocus(out, look, { placeTag: opts.placeTag, zone: `${blockText(out, 'FRAMING')} ${blockText(out, 'SCENE')} ${blockText(out, 'FOCUS')}` });
      if (!add) continue;
      const m2 = intoLabeledBlock(out, label, add);
      if (m2 === null) extra.push(`${label} ${add}`);
      else out = m2;
      continue;
    }
    const merged = intoLabeledBlock(out, label, t);
    if (merged === null) extra.push(`${label} ${t}`);
    else out = merged;
  }
  return extra.length ? `${out}${out ? '\n\n' : ''}${extra.join('\n\n')}` : out;
}

// The text of a labelled block (`LABEL …` / `Label: …` up to the next block), or '' when there is none.
function blockText(text, label) {
  const lines = String(text || '').split('\n');
  const head = new RegExp(`^\\s*(?:${label}\\b(?!-)|${label}\\s*:)`, 'i');
  const at = lines.findIndex((l) => head.test(l) && (/:/.test(l.slice(0, label.length + 3)) || new RegExp(`^\\s*${label}\\b`).test(l)));
  if (at < 0) return '';
  const out = [lines[at]];
  for (let i = at + 1; i < lines.length; i += 1) {
    if (!lines[i].trim() || /^\s*[A-Z]{3,}\b(?:\s|:|$)/.test(lines[i]) || BLOCK_NAME.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join(' ');
}
// The frame edges to add to a framing text: the shot size from the panel, else the one the text names, else the
// focal length's default; nothing when the text already says where the frame ends (6.12).
const SEED_HS_NAME = /\b(?:head[- ]and[- ]shoulders|medium|chest[- ]up)(?:\s+close-?up)?(?:\s+shot)?/i;
export function framingEdges(theirs, look, family = null) {
  const l = look || {};
  if (HAS_EDGES.test(theirs || '')) {
    // Their own edges stay; on Seedance only the head-and-shoulders name becomes the one-step-tighter one (12.28: the
    // Studio run kept "Head-and-shoulders close-up" next to the new edges and came out between the two sizes).
    const named0 = SHOT_WORDS.find(([, re]) => re.test(theirs || ''))?.[0] || null;
    if (family === 'seedance' && !l.shot && named0 === 'head-shoulders' && SEED_HS_NAME.test(theirs || '')) return { shot: named0, text: '', nameOnly: true, swap: { from: SEED_HS_NAME, to: SEEDANCE_SHOTS['head-shoulders'].name } };
    return null;
  }
  // A group in the frame: the edges of one person's head and waist would crop the others (Codex x95, 12.12 dry run).
  if (GROUP_FRAME.test(theirs || '')) return null;
  const named = SHOT_WORDS.find(([, re]) => re.test(theirs || ''))?.[0] || null;
  const subject = l.subject || (l.shot || PERSON_HINT.test(theirs || '') ? 'person' : 'none');
  const shot = l.shot || named || (l.on !== false && l.focal && subject === 'person' ? FOCAL_SHOT[l.focal] : null);
  if (!shot || subject !== 'person') return null;
  // The panel's size against another one named in the text: the text's words are swapped for the panel's.
  let swap = l.shot && named && named !== l.shot ? { from: new RegExp(`(?:${SHOT_WORDS.find(([id]) => id === named)[1].source})(?:\\s+shot)?`, 'i'), to: SHOT_NAME[l.shot] } : null;
  // Seedance: the head-and-shoulders words become the one-step-tighter name (12.28).
  const seed = family === 'seedance' ? SEEDANCE_SHOTS[shot] : null;
  if (seed && swap) swap = { ...swap, to: seed.name };
  // "Head-and-shoulders close-up" too (12.28 Studio run: Astra kept the old name, the frame came out between the two).
  else if (seed && named === shot && SEED_HS_NAME.test(theirs || '')) swap = { from: SEED_HS_NAME, to: seed.name };
  return { shot, text: shotEdges(shot, family), swap };
}
const SHOT_NAME = { full: 'full-body shot', knees: 'knees-up shot', waist: 'waist-up shot', 'head-shoulders': 'head-and-shoulders shot', face: 'face close-up' };
// Shot size in the panel and in the author's framing line disagree: the panel's is used, the person is told (6.12).
export function framingConflict(text, look) {
  const panel = cleanLook(look)?.shot;
  const named = shotFromText(text);
  if (!panel || !named || panel === named) return null;
  const label = (id) => SHOTS.find((x) => x.id === id)?.label || id;
  return `Shot size: the prompt says "${label(named)}", the camera panel "${label(panel)}" — the panel's is used.`;
}
// The parts of the Seedance focus wording the prompt does not say yet, joined, or '' (6.12).
function missingFocus(text, look, { shot = null, placeTag = null, zone = '' } = {}) {
  const fp = focusParts(look, { userText: text, shot, placeTag });
  if (!fp) return '';
  const add = [];
  if (fp.dist && !HAS_DISTANCE.test(zone)) add.push(fp.dist);
  if (!HAS_LEVEL.test(zone)) add.push(fp.text);
  if (fp.shape && !HAS_SHAPE.test(zone)) add.push(fp.shape);
  if (fp.place && !HAS_PLACE_ROLE.test(text)) add.push(fp.place);
  return add.join(' ');
}

// Adds `t` to the end of the user's own block (`LABEL text…` up to the next blank line or
// the next capitalised label), or returns null when the prompt has no such block.
// Block names the memos and Adapt write ("Camera:", "[Overall style]"…): a line starting with
// one ends the block before it. Other "Word:" lines ("Note: she smiles") stay inside it.
const BLOCK_NAME = /^\s*(?:\[[A-Za-z ]{3,30}\]|(?:references?|subject|action|scene|style|camera|sound|audio|beats|look|lighting|light|mood|dialogue|objects|background|focus|framing|tech|keep|visual style|camera tone|overall style|shot \d+)\s*:)/i;
function intoLabeledBlock(text, label, t) {
  const lines = text.split('\n');
  const head = new RegExp(`^\\s*(?:${label}\\b(?!-)|${label}\\s*:)`, 'i');
  const exact = new RegExp(`^\\s*(?:${label}\\b(?!-)|${label[0]}${label.slice(1).toLowerCase()}\\s*:)`);
  const at = lines.findIndex((l) => exact.test(l) || (head.test(l) && /:/.test(l.slice(0, label.length + 3))));
  if (at < 0) return null;
  let end = at;
  for (let i = at + 1; i < lines.length; i += 1) {
    if (!lines[i].trim() || /^\s*[A-Z]{3,}\b(?:\s|:|$)/.test(lines[i]) || BLOCK_NAME.test(lines[i])) break;
    end = i;
  }
  const line = lines[end].replace(/\s+$/, '');
  const onLabelOnly = end === at && new RegExp(`^\\s*${label}\\s*:?$`, 'i').test(line);
  lines[end] = onLabelOnly ? `${line} ${t}` : `${/[.!?]$/.test(line) ? line : `${line}.`} ${t}`;
  return lines.join('\n');
}
