// P1 — the scene portrait (spec step 2; research/director-spec/spec/02-astra-passes.md §3, 01-data-model.md §5–8;
// Codex x135). One multimodal pass before the director: the whole known place and every known light source — author
// asserted, seen in a reference picture (also when off or outside the later shot), or inferred and kept uncertain. It
// proposes no shot. The server gives every record a durable id from its evidence (never the model's own ids), so the
// same text and pictures give the same ids, and the director, the light department, the writer view and the contract
// all speak about the same sources.
import { FAMILIES } from './astra-light.js';
import { createHash } from 'node:crypto';
import { locateSpan } from './astra-contract.js';
import { ShotMapError, BEARINGS, RADII, ELEVATIONS } from './shot-map.js';

export const PORTRAIT_VERSION = 'scene-portrait/1';
const OBJECT_KINDS = ['person', 'animal', 'product', 'prop', 'architecture', 'landscape', 'light-fixture', 'surface'];
const EVIDENCE = ['author', 'reference', 'inferred'];
const STATES = ['on', 'off', 'uncertain'];
const SIZES = ['point', 'small', 'area', 'extended'];
// Stage B (Codex x158 blocker 1): a source records how it gives light — its emitting family (light-atlas/1) and the size
// of the part the light comes out of — never one hardness for the whole fixture ("mixed" broke the shaded pendants).
const FAMILY_KEYS = FAMILIES;

const str = (x, n = 120) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const pick = (x, list, d = null) => (list.includes(x) ? x : d);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const box = (b) => (Array.isArray(b) && b.length === 4 && b.every((v) => num(v) != null && v >= 0 && v <= 1) && b[2] > b[0] && b[3] > b[1] ? b.map(Number) : null);
const coord = (c) => (c && typeof c === 'object' ? { bearing: pick(c.bearing, BEARINGS, null), radius: pick(c.radius, RADII, null), elevation: pick(c.elevation, ELEVATIONS, 'level') } : null);
const tagOf = (t) => { const s = String(t || '').trim(); return /^@[a-z][a-z0-9_]*$/i.test(s) ? s.toLowerCase() : null; };
// Identity never uses free names: a source is identified by its coarse class, an object by its kind (Codex x136).
// Sun and sky are natural sources only by a positive list of their own names (Codex x147, x148): anything else that
// mentions daylight or the sun ("daylight projector", "sun-shaped wall light", "skylight") is a made thing.
const SKY_ADJ = '(?:clear|open|overcast|cloudy|grey|gray|blue|bright|pale|white|evening|morning|night|dusk|dawn|twilight|sunset|sunrise|winter|summer|stormy|hazy|dark|warm|cool)';
export const NATURAL = { moon: /^(?:the )?(?:(?:full|half|crescent|pale|bright|low|rising|setting) )?(?:moon|moonlight|starlight|stars|starry sky)$/, sun: new RegExp('^(?:the )?(?:(?:low|high|bright|warm|setting|rising|evening|morning|midday|afternoon|winter|summer) )?(?:sun|sunlight|sunshine|direct sunlight)$'),
  sky: new RegExp(`^(?:the )?(?:(?:${SKY_ADJ} ){0,2}(?:sky|skies)|daylight|natural daylight|overcast|overcast daylight)$`) };
export const naturalClass = (kind) => { const k = String(kind || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim(); return NATURAL.sun.test(k) ? 'sun' : NATURAL.sky.test(k) ? 'sky' : NATURAL.moon.test(k) ? 'night-sky' : null; };
const SOURCE_CLASSES = [['opening', /\bwindow|skylight|door(?:way)?|opening|arch\b|glazing|curtain/], ['flame', /\bcandle|fire|flame|torch|lantern|fireplace/], ['screen', /\bscreen|monitor|tv\b|television|display|sign|neon|billboard|phone|laptop/], ['fixture', /lamp|light|bulb|pendant|chandelier|sconce|spot|fixture|led|tube|fluorescent|strip|fairy|string|headlight|torch/], ['reflection', /reflect|glint|mirror|water/]];
export const sourceClass = (k) => { const t = String(k || '').toLowerCase(); return naturalClass(t) || (SOURCE_CLASSES.find(([, re]) => re.test(t)) || ['other'])[0]; };
const kindKey = (k) => String(k || '').toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().replace(/\s+/g, ' ').replace(/(?:ies)$/, 'y').replace(/(?<!s)s$/, '');

// The writer and the light plan say a thing by its name ("Behind the woman …"): a common-noun name gets "the" when the
// portrait gave none (proper names and names with a determiner stay).
const DETERMINER = /^(?:the|a|an|her|his|their|its|this|that|these|those|my|our|your)\s/i;
// A capitalised first word is a proper name only when the author wrote it capitalised inside a sentence ("Anna");
// "Woman" or "Ceiling Lamp" are common nouns and get lower case and "the" (Codex x137).
const COMMON_PEOPLE = /^(?:woman|man|girl|boy|person|lady|gentleman|guy|child|kid|baby|teenager|waiter|waitress|barista|chef|cook|mother|father|friend|stranger|customer|driver|officer|doctor|nurse)$/i;
function withArticle(n, typed = '') {
  if (DETERMINER.test(n)) return n.replace(DETERMINER, (m) => m.toLowerCase());
  const first = n.split(/\s+/)[0];
  if (/^\d/.test(n)) return n;
  // A proper name: capitalised, not a common word for a person or thing, and written capitalised by the author.
  if (/^\p{Lu}/u.test(first) && !COMMON_PEOPLE.test(first) && n.split(/\s+/).length <= 3 && new RegExp(`(?<![\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(typed) && !/\b(?:lamp|light|table|chair|window|wall|door|shelf)\b/i.test(n)) return n;
  return `the ${n.replace(/\b(\p{Lu})(\p{Ll}+)\b/gu, (m, a, b) => a.toLowerCase() + b)}`;
}

// Stable JSON (sorted keys) → short hash: the durable id.
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
export const stableId = (ns, key) => `${ns}:${createHash('sha256').update(`astra-portrait-id/1\0${stable(key)}`).digest('hex').slice(0, 16)}`;

// Left-to-right, top-to-bottom order of boxes (small box noise never changes ids unless two items cross).
const centre = (b) => (b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) * (b[3] - b[1])] : [9, 9, 0]);
function ranks(items, groupKey, boxOf) {
  const groups = new Map();
  for (const it of items) { const k = groupKey(it); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  const out = new Map();
  for (const list of groups.values()) {
    list.sort((a, b) => { const p = centre(boxOf(a)); const q = centre(boxOf(b)); return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || String(a.coordKey).localeCompare(String(b.coordKey)); });
    list.forEach((it, i) => out.set(it, i + 1));
  }
  return out;
}

// The author's words for a record: an exact span of the typed text, or the record is refused (the pass is asked again).
function authorSpan(typed, quote, where) {
  const loc = quote ? locateSpan(typed, quote) : null;
  if (!loc) throw new ShotMapError(`portrait: ${where} is marked as the author's, but "${str(quote, 60)}" is not copied exactly from the author's text`);
  return { start: loc.start, end: loc.end };
}

// "X is the only light" in English or Russian — only phrasings about light, never "only light rain" or "the only
// source of income" (Codex x138).
export const EXCLUSIVE = new RegExp([
  String.raw`\b(?:is|are) the only (?:light|lights|light sources?|sources? of light|lighting)\b`,
  String.raw`\bthe only (?:light|light source|source of light) (?:is|comes|in the (?:scene|shot|frame))\b`,
  // "the only light in <any place words> is / comes from …" — the place is any noun phrase, never a named type (Codex x141).
  String.raw`\bthe only (?:light|lights|light sources?|sources? of light) (?:in|of|inside|at|on) (?:[^\s.!?,;]+ ){1,5}?(?:is|are|comes|come)\b`,
  String.raw`\b(?:alone|only) (?:light|lights|illuminate|illuminates) (?:the|her|him|them|it|this)\b`,
  String.raw`\bonly (?:the )?[a-z-]+(?: [a-z-]+)? (?:light|lights|illuminate|illuminates) (?:the|her|him|them|it|this)\b`,
  String.raw`\blit only by\b`, String.raw`\bonly (?:lit|illuminated) by\b`,
  String.raw`\bno other (?:light|lights|light sources?|sources? of light|lighting)\b`,
  String.raw`\bsole (?:light|light sources?|sources? of light)\b`,
  String.raw`единственн\S*\s+(?:свет|источник\S*\s+свет)`,
  String.raw`(?:светят|светит|освещают|освещает|горят|горит)\s+только(?=[\s.,!?]|$)`, String.raw`только\s+\S+(?:\s+\S+)?\s+(?:светят|светит|освещают|освещает)`,
  String.raw`кроме\s+\S+(?:\s+\S+)?\s+(?:свет\S*|источник\S*)\s+нет`, String.raw`другого\s+света\s+нет`,
].join('|'), 'i');

// One controlled noun per kind of source (Codex x138): the 12.59 light plan says "two pendant lamps", "the ceiling
// lamp"; free variants map here, in priority order.
const CANON = [
  ['pendant lamp', /pendant|hanging (?:lamp|light)|dome (?:lamp|light)/], ['ceiling lamp', /ceiling|overhead|recessed|downlight|flush/],
  ['street lamp', /street|lamp ?post|pole|sodium|road ?lamp/], ['wall lamp', /sconce|wall (?:lamp|light)/], ['floor lamp', /floor lamp|standing lamp/],
  ['table lamp', /table lamp|desk lamp|bedside/], ['chandelier', /chandelier/], ['string light', /string|fairy|garland/], ['lantern', /lantern/],
  ['candle', /\bcandle/], ['fireplace', /fireplace|hearth/], ['fire', /\bfire\b|bonfire|flame/], ['sign', /\bsigns?\b|\bneon\b|billboard/], ['screen', /\bscreens?\b|monitor|\btv\b|television|laptop|\bphone|\bdisplay\b(?![\s-]+cases?\b)/],
  ['window', /window|glazing|skylight/], ['bulb', /bulb/], ['lightbox', /lightbox|display[\s-]+cases?\b|vitrine/],
];
export const canonicalKind = (kind, cls) => { const k = String(kind || '').toLowerCase().replace(/^(?:the|a|an) /, '').trim(); if (['sky', 'sun'].includes(cls)) return cls; const hit = CANON.find(([, re]) => re.test(k)); return hit ? hit[0] : ({ fixture: 'lamp', opening: 'window', screen: 'screen', flame: 'candle' })[cls] || k || 'light'; };
// The source kinds a quote names, by whole-word aliases of each canonical kind.
const ALIASES = {
  'pendant lamp': /\b(?:pendant|pendants|pendant (?:lamps?|lights?)|hanging (?:lamps?|lights?)|dome (?:lamps?|lights?))\b|подвес/i,
  'ceiling lamp': /\b(?:ceiling|overhead) (?:lamps?|lights?)\b|потолочн/i,
  'street lamp': /\b(?:street ?(?:lamps?|lights?)|lamp ?posts?|sodium (?:lamps?|lights?))\b|фонар/i,
  'wall lamp': /\b(?:sconces?|wall (?:lamps?|lights?))\b|бра\b/i, 'floor lamp': /\bfloor lamps?\b|торшер/i, 'table lamp': /\b(?:table|desk|bedside) lamps?\b|настольн/i,
  chandelier: /\bchandeliers?\b|люстр/i, 'string light': /\b(?:string|fairy) lights?\b|гирлянд/i, lantern: /\blanterns?\b/i, candle: /\bcandles?\b|свеч/i,
  fireplace: /\bfireplace\b|камин/i, sign: /\b(?:signs?|neon)\b|вывеск|неон/i, screen: /\b(?:screens?|monitors?|tv|television)\b|экран/i, window: /\bwindows?\b|окн/i,
};
const mentionedKinds = (q) => new Set(Object.entries(ALIASES).filter(([, re]) => re.test(q)).map(([k]) => k));

// Words a quote may use for a source: its canonical noun, its head word, and its own kind words.
const nounsOf = (x) => { const c = canonicalKind(x.kind, x.cls || x.sourceClass); const own = String(x.kind || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3 && !/^(?:light|lamp)$/.test(w)); return [...new Set([c, c.split(' ').pop(), ...own, ...(c === 'pendant lamp' ? ['pendant'] : []), ...(/lamp$/.test(c) ? ['lamp'] : []), 'light'].filter(Boolean))].filter((n) => n !== 'light' || /light/.test(c)); };

// An author claim must name its own thing (Codex x143): a quote that is the author's words but about something else
// never gives author authority. A source is named by an alias of its kind (English or Russian) or a word of its object's
// name; an object by a word of its name. A quote without Latin letters is checked for sources by the aliases only;
// for objects that language check belongs to step 3 (reference and author authority).
// A usable place: a position needs a bearing and a distance; an incoming direction needs a bearing.
const placed = (c, mode) => Boolean(c && c.bearing && (mode === 'incoming-direction' || c.radius));
// A horizontal position (bearing, distance) is a fact only with evidence (Gate 1c E, Codex x171): a sighting on a
// picture, or words of the author (or of an anchor) that say a side or a direction. "On the ceiling" says a height only.
// Without it only the height stays and the light is said by its height ("from above") — never a guessed side.
// Absolute side words: a side of the frame or the room ("left", "right"), or a side of a person ("behind her", "in front
// of him", "to her left"). Words that relate it to another thing ("beside the window", "behind the counter", "by her
// bed") place it only through an anchor to a thing that is itself placed (Codex x172, x173).
const SIDE_WORDS = /\b(?:frame|screen|camera)[ -](?:left|right)\b|\bon the (?:left|right)\b(?!(?:-hand)?\s+(?:(?:side|wall|corner|end)\s+)?of\b)|\b(?:left|right)(?:-hand)?\s+(?:side|wall|corner)\b(?!\s+of\b)|\b(?:behind|in front of|beside|next to|opposite|across from|facing)\s+(?:her|him|them|me|us|you|the (?:woman|man|girl|boy|person|people|couple|child|subject))\b|\bto (?:her|his|their|my|your) (?:left|right)\b|(?:слева|справа)(?!\s+от)|за (?:ней|ним|ними|спиной)|перед (?:ней|ним|ними)|напротив (?:неё|нее|него|них)/i;
const sidedBy = (...texts) => texts.some((t) => SIDE_WORDS.test(String(t || '')));
const heightOnly = (c) => (c ? { bearing: null, radius: null, elevation: c.elevation || null } : null);
const SKYWORDS = { sky: (q) => /\bsk(?:y|ies)\b/i.test(q) || tokens(q).some((w) => /^неб(?:о|а|е|у|ом|еса)$/.test(w)), sun: (q) => /\bsun(?:light|shine|ny|lit)?\b/i.test(q) || tokens(q).some((w) => /^солн(?:ц|ечн)/.test(w)) };
// Words, Unicode-aware. Generic nouns (a lamp, a light — any language listed) never name one thing by themselves:
// they are kept out of name matching and checked for ambiguity instead (Codex x144, x145).
const tokens = (q) => String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const GENERIC = [
  // "lamp" / "лампа" are lamps; "светильник" is any light fixture (Codex x146): each word has its own candidates.
  { word: (w) => /^(?:lamps?)$/.test(w) || /^ламп/.test(w), of: (s) => /lamp/.test(canonicalKind(s.kind, s.cls)) },
  { word: (w) => /^светильник/.test(w), of: (s) => /lamp|chandelier|lantern|bulb|string light|lightbox/.test(canonicalKind(s.kind, s.cls)) },
  { word: (w) => /^(?:lights?|lighting)$/.test(w) || /^свет(?:а|у|ом|е)?$/.test(w), of: () => true },
];
const isGeneric = (w) => GENERIC.some((g) => g.word(w));
const wordsOf = (...xs) => new Set(xs.flatMap(tokens).filter((w) => w.length > 2 && !isGeneric(w) && !/^(?:the|and|with|from)$/.test(w)));
const hasWord = (quote, words) => tokens(quote).some((w) => words.has(w) || words.has(w.replace(/(?:es|s)$/, '')));
const sameWords = (a, b) => tokens(a).join(' ') === tokens(b).join(' ');
function quoteNamesSource(quote, src, obj) {
  const c = canonicalKind(src.kind, src.sourceClass);
  if (SKYWORDS[c]?.(quote)) return true;
  if (mentionedKinds(quote).has(c)) return true;
  return hasWord(quote, wordsOf(src.kind, obj?.name, ...(obj?.aliases || [])));
}
// One resolver for every author naming of sources — state claims and "only light" (Codex x148): the sources the quote
// names specifically; otherwise the candidates of its narrowest generic noun, singular or plural. Uncertain (inferred)
// sources are never candidates.
const PLURAL_GENERIC = (w) => /^(?:lamps|lights)$/.test(w) || /^ламп(?:ы|ами|ах)$/.test(w) || /^светильник(?:и|ами|ах|ов)$/.test(w);
// The author's words are ambiguous (one thing named, several fit): only the author can say which — Astra stops and
// asks, it never picks one (Denis 9.12). Not a model error, so it is never retried.
export class AuthorAmbiguity extends Error {}
const objName = (o) => tokens(o?.name).filter((w) => !/^(?:the|a|an)$/.test(w)).join(' ');
function nameCandidates(quote, sources, objects) {
  const objOf = (x) => objects.find((o) => (x.objectId && o.id === x.objectId) || (x.objectLocalId && o.localId === x.objectLocalId));
  // Candidates: every established source — one with a known state, or an uncertain one whose fixture the author or a
  // picture gives (Codex x151); only wholly inferred sources are left out.
  const known = sources.filter((x) => x.state !== 'uncertain' || ['author', 'reference'].includes(objOf(x)?.evidence));
  const q = ` ${tokens(quote).join(' ')} `;
  // A full object name in the quote ("the left table lamp") picks that object before any kind word does.
  const exact = known.filter((x) => { const k = objName(objOf(x)); return k.includes(' ') && q.includes(` ${k} `); });
  const named = known.filter((x) => quoteNamesSource(quote, { kind: x.kind, sourceClass: x.cls }, objOf(x)));
  const all = exact.length ? [...new Set([...exact, ...named])] : named;
  if (all.length) {
    const words = new Set(all.flatMap((x) => [...wordsOf(x.kind, objOf(x)?.name, canonicalKind(x.kind, x.cls))]));
    const pluralNoun = tokens(quote).some((w) => PLURAL_GENERIC(w) || (w.endsWith('es') && words.has(w.slice(0, -2))) || (w.endsWith('s') && words.has(w.slice(0, -1)))
      || (/[ыи]$/.test(w) && [...words].some((n) => n.length > 3 && /[а-яё]/.test(n) && w.startsWith(n.slice(0, -1)))));
    // A plural noun ("the left and right table lamps") names every source it fits; several full names ("the left table
    // lamp and the right table lamp") name exactly those; one full name names that one (Codex x150).
    if (pluralNoun) return { specific: true, plural: true, set: named.length ? named : all };
    if (exact.length > 1) return { specific: true, plural: true, set: exact };
    if (exact.length === 1) return { specific: true, plural: false, set: exact };
    return { specific: true, plural: false, set: named };
  }
  const g = GENERIC.find((x) => tokens(quote).some(x.word));
  if (!g) return { specific: false, set: [], generic: false };
  return { specific: false, generic: true, plural: tokens(quote).filter(g.word).some(PLURAL_GENERIC), set: known.filter((x) => g.of(x)) };
}
const ambiguous = (quote, set) => new AuthorAmbiguity(`Your text says "${str(quote, 80)}", but the scene has ${set.length} of them (${set.map((x) => x.kind).join(', ')}). Say which one — for example where it is — and try again.`);
// What the author's words say about a source's state: "off" words, "on" words, or nothing (then the claim stands on the
// quote naming it). Both or neither → no polarity (Codex x149).
const OFF_WORDS = /\b(?:off|unlit|switched off|turned off|not (?:be |been |being )?(?:lit|on|burn|burns|burning|glow|glows|glowing|shine|shines|shining|switched on|turned on))\b|выключ|не гор|не свет|не включ|погас/i;
const NOT_OFF = /\bnot (?:be |been )?(?:off|switched off|turned off|unlit)\b|не выключ|не погас/i;
const ON_WORDS = /\b(?:is on|are on|turned on|switched on|lit|glows?|glowing|burns?|burning|shines?|shining)\b|включ|горит|горят|светит|светят/i;
const polarityOf = (q0) => { const q = String(q0 || '').replace(/[’']/g, "'").replace(/\b(ca|wo|is|are|was|were|does|do|did|has|have|had|should|would|could)n't\b/gi, (m, a) => `${a === 'wo' ? 'will' : a === 'ca' ? 'can' : a} not`); if (NOT_OFF.test(q)) return OFF_WORDS.test(q.replace(NOT_OFF, ' ')) ? null : 'on'; const off = OFF_WORDS.test(q); const on = ON_WORDS.test(q.replace(OFF_WORDS, ' ')); return off && !on ? 'off' : on && !off ? 'on' : null; };
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

function quoteNamesObject(quote, obj) {
  if (!/[a-z]/i.test(String(quote || ''))) return true;
  return hasWord(quote, wordsOf(obj.name, ...(obj.aliases || [])));
}

// --- Normalize + durable ids ------------------------------------------------------------------------------------------
export function normalizePortrait(raw, { typed = '', tags = [] } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ShotMapError('portrait: not an object');
  const known = new Set((tags || []).map((t) => tagOf(`@${String(t?.tag || t).replace(/^@/, '')}`)).filter(Boolean));
  // A box is evidence of where a thing stands in the scene only on a picture of the place (Codex x183): a lamp seen on a
  // character, wardrobe or product picture tells nothing about the shot's room. Without any roles given, every tag counts.
  const roleOf = new Map((tags || []).map((t) => [tagOf(`@${String(t?.tag || t).replace(/^@/, '')}`), t?.role || null]));
  const anyRole = [...roleOf.values()].some(Boolean);
  const onPlace = (tag, b) => Boolean(b && (!anyRole || ['place', 'background-piece'].includes(roleOf.get(tagOf(tag)) || '')));
  const tagOk = (t) => { const x = tagOf(t); return x && (!known.size || known.has(x)) ? x : null; };
  const seenLocal = new Set();
  const local = (id, what) => { const s = str(id, 40); if (!s) throw new ShotMapError(`portrait: ${what} without localId`); if (seenLocal.has(s)) throw new ShotMapError(`portrait: duplicate localId ${s}`); seenLocal.add(s); return s; };
  const place = raw.place && typeof raw.place === 'object' ? raw.place : {};
  // The place itself never places anything (it is everywhere); a window or a wall seen on a picture does (Codex x175).
  const placeLocal = str(place.objectLocalId, 40) || null;
  if (raw.version !== PORTRAIT_VERSION) throw new ShotMapError(`portrait: version ${str(raw.version, 30)}, expected ${PORTRAIT_VERSION}`);
  const objectsRaw = Array.isArray(raw.objects) ? raw.objects : [];
  const sourcesRaw = Array.isArray(raw.sources) ? raw.sources : [];
  if (objectsRaw.length > 60 || sourcesRaw.length > 40) throw new ShotMapError('portrait: more than 60 objects or 40 sources — merge the small things, keep every light source');
  if (!objectsRaw.length) throw new ShotMapError('portrait: no objects');
  // Objects.
  const objects = objectsRaw.map((o) => {
    const localId = local(o?.localId, 'object');
    const evidence = pick(o?.evidence, EVIDENCE, 'inferred');
    const refTag = tagOk(o?.refTag);
    if (evidence === 'reference' && !refTag) throw new ShotMapError(`portrait: object ${localId} is a reference observation without a valid reference tag`);
    if (o?.refBox != null && !box(o.refBox)) throw new ShotMapError(`portrait: object ${localId} has an invalid refBox`);
    if (evidence === 'reference' && !box(o?.refBox)) throw new ShotMapError(`portrait: object ${localId} is seen in ${refTag} but has no refBox`);
    // A display, screen or terminal is a prop, not a light fixture (Denis 11.12, Codex x224): it may glow (a source of
    // its own), but it is never a fixture that must be on or off, nor one the director places.
    const name0 = withArticle(str(o?.name, 60) || localId, typed);
    const kind0 = pick(o?.kind, OBJECT_KINDS, 'prop');
    const kindR = kind0 === 'light-fixture' && /\b(?:checkouts?|payments?|registers?|terminals?|displays?|screens?|monitors?|phones?|televisions?|tvs?|laptops?)\b/i.test(name0) && !/\b(?:lamps?|lights?|bulbs?|lanterns?|sconces?|chandeliers?|pendants?|lightbox(?:es)?|display[\s-]+cases?|vitrines?|spotlights?|downlights?|fixtures?|luminaires?|fresnels?|torches?|candles?|neon|strip ?lights?)\b/i.test(name0) ? 'prop' : kind0;
    const rec = { localId, kind: kindR, name: name0, aliases: (Array.isArray(o?.aliases) ? o.aliases : []).map((a) => str(a, 60)).filter(Boolean).slice(0, 4),
      sceneCoord: coord(o?.sceneCoord), elevationGiven: pick(o?.sceneCoord?.elevation, ELEVATIONS, null), anchor: o?.anchor && typeof o.anchor === 'object' ? { relation: str(o.anchor.relation, 30) || null, objectLocalId: str(o.anchor.objectLocalId, 40) || null, words: str(o.anchor.words, 80) || null } : null,
      evidence, refTag, refBox: box(o?.refBox), authorQuote: str(o?.authorQuote, 200) || null, surfaces: (Array.isArray(o?.surfaces) ? o.surfaces : []).map((s) => str(s, 30)).filter(Boolean).slice(0, 8) };
    if (evidence === 'author') rec.span = authorSpan(typed, rec.authorQuote, `object ${localId}`);
    if (evidence === 'author' && !quoteNamesObject(rec.authorQuote, rec)) throw new ShotMapError(`portrait: object ${localId} is marked as the author's, but "${str(rec.authorQuote, 60)}" does not name it`);
    rec.coordKey = rec.sceneCoord ? `${rec.sceneCoord.bearing}|${rec.sceneCoord.radius}|${rec.sceneCoord.elevation}` : '';
    return rec;
  });
  // Object ids: author → its exact span; reference → tag + kind + left-to-right rank; inferred → kind + coordinate + rank.
  const refRank = ranks(objects.filter((o) => o.evidence === 'reference'), (o) => `${o.refTag}|${o.kind}`, (o) => o.refBox);
  const infRank = ranks(objects.filter((o) => o.evidence === 'inferred'), (o) => `${o.kind}|${o.coordKey}`, (o) => o.refBox);
  const authRank = ranks(objects.filter((o) => o.evidence === 'author'), (o) => `${o.span.start}|${o.span.end}|${o.kind}|${o.refTag || ''}`, (o) => o.refBox);
  const objId = new Map();
  for (const o of objects) {
    const ns = o.kind === 'person' ? 'subject' : 'object';
    const key = o.evidence === 'author' ? { e: 'author', span: o.span, kind: o.kind, tag: o.refTag || null, rank: authRank.get(o) }
      : o.evidence === 'reference' ? { e: 'reference', tag: o.refTag, kind: o.kind, rank: refRank.get(o) }
        : { e: 'inferred', kind: o.kind, coord: o.coordKey, rank: infRank.get(o) };
    o.id = stableId(ns, key);
    objId.set(o.localId, o.id);
  }
  const ids = new Set();
  for (const o of objects) { if (ids.has(o.id)) throw new ShotMapError(`portrait: two objects have the same identity (${o.name})`); ids.add(o.id); }
  for (const o of objects) if (o.anchor?.objectLocalId) { o.anchor.objectId = objId.get(o.anchor.objectLocalId) || null; if (!o.anchor.objectId) throw new ShotMapError(`portrait: object ${o.localId} is anchored to an unknown object ${o.anchor.objectLocalId}`); }
  // A person with no side of their own stands where the thing they are anchored to stands, when that thing is placed by a
  // picture or by side words ("sits at the wooden table" seen on the place picture) — Codex x174: a side of the light
  // needs a placed subject, and this is the subject's evidence. Their own height stays.
  for (const o of objects) {
    if (o.kind !== 'person' || o.sceneCoord?.bearing || !o.anchor?.objectId) continue;
    const a = objects.find((x) => x.id === o.anchor.objectId);
    const evidenced = a && a.localId !== placeLocal && (onPlace(a.refTag, a.refBox) || sidedBy(a.authorQuote, a.anchor?.words));
    // Only where she is with the thing (at, on, by, beside, near, in, against): "opposite the window" or "facing the
    // door" is somewhere else (Codex x177).
    const together = /^(?:at|on|by|beside|next to|near|in|inside|against|over|under|above|below|seated at|sitting at|standing at)$/i.test(String(o.anchor.relation || '').trim()) && !/\b(?:opposite|across|facing|behind|in front of|away from)\b/i.test(String(o.anchor.words || ''));
    if (together && evidenced && a.sceneCoord?.bearing && (a.sceneCoord.bearing === 'centre' || a.sceneCoord.radius)) o.sceneCoord = { bearing: a.sceneCoord.bearing, radius: a.sceneCoord.radius, elevation: o.sceneCoord?.elevation || 'level' };
  }
  // Sources.
  const sources = sourcesRaw.map((s) => {
    const localId = local(s?.localId, 'source');
    const objectLocalId = str(s?.objectLocalId, 40) || null;
    const objectId = objectLocalId ? objId.get(objectLocalId) : null;
    if (objectLocalId && !objectId) throw new ShotMapError(`portrait: source ${localId} points to an unknown object ${objectLocalId}`);
    let evidence = pick(s?.stateEvidence, EVIDENCE, 'inferred');
    let state = pick(s?.state, STATES, 'uncertain');
    const seenIn = (Array.isArray(s?.seenIn) ? s.seenIn : []).map((v) => {
      if (v?.refBox != null && !box(v.refBox)) throw new ShotMapError(`portrait: source ${localId} has an invalid sighting box`);
      return { tag: tagOk(v?.tag), refBox: box(v?.refBox), observedState: pick(v?.observedState, ['on', 'off'], null) };
    }).filter((v) => v.tag).sort((a, b) => a.tag.localeCompare(b.tag) || centre(a.refBox)[0] - centre(b.refBox)[0]);
    const rec = { localId, kind: str(s?.kind, 40) || 'light', objectId, objectLocalId, coordMode: s?.coordMode === 'incoming-direction' ? 'incoming-direction' : 'position', sceneCoord: s?.sceneCoord && typeof s.sceneCoord === 'object' ? { ...coord(s.sceneCoord), elevation: pick(s.sceneCoord.elevation, ELEVATIONS, null) } : null,
      anchor: s?.anchor && typeof s.anchor === 'object' ? { relation: str(s.anchor.relation, 30) || null, objectLocalId: str(s.anchor.objectLocalId, 40) || null, words: str(s.anchor.words, 80) || null } : null,
      seenIn, colour: str(s?.colour, 40) || null, hardness: null, family: pick(s?.family, FAMILY_KEYS, 'unknown'), familyEvidence: pick(s?.familyEvidence, ['author', 'reference', 'inferred'], null), apertureSize: pick(s?.apertureSize, SIZES, null), size: pick(s?.size, SIZES, 'small'), authorQuote: str(s?.authorQuote, 200) || null };
    if (rec.anchor?.objectLocalId) { rec.anchor.objectId = objId.get(rec.anchor.objectLocalId) || null; if (!rec.anchor.objectId) throw new ShotMapError(`portrait: source ${localId} is anchored to an unknown object`); }
    // One rule for uncertainty: an inferred source, or any source whose state is uncertain, is result-only — never a
    // fixture and never seen in a picture (Codex x136).
    if (evidence === 'inferred' || state === 'uncertain') { evidence = 'inferred'; state = 'uncertain'; rec.seenIn = []; rec.objectId = null; rec.anchor = rec.anchor ? { ...rec.anchor } : null; }
    if (evidence === 'author') rec.stateSpan = authorSpan(typed, rec.authorQuote, `source ${localId}`);
    if (evidence === 'author' && !quoteNamesSource(rec.authorQuote, { kind: rec.kind, sourceClass: sourceClass(rec.kind) }, objects.find((o) => o.localId === objectLocalId))) rec.genericClaim = true;
    // A horizontal position needs evidence (Codex x171): the source's own sighting or side words, or those of its fixture
    // object. The sun and the sky keep their incoming direction (their own rules decide it).
    const fixture = objects.find((o) => o.localId === objectLocalId);
    // A thing is placed by a picture box or its own absolute side words; the place itself (architecture) never places.
    const placedObj = (id) => { const o = objects.find((x) => x.id === id); return Boolean(o && o.localId !== placeLocal && (onPlace(o.refTag, o.refBox) || sidedBy(o.authorQuote, o.anchor?.words))); };
    const nearPlaced = (a) => Boolean(a?.objectId && a.relation && placedObj(a.objectId));
    const sided = rec.seenIn.some((v) => onPlace(v.tag, v.refBox)) || sidedBy(rec.authorQuote, rec.anchor?.words) || nearPlaced(rec.anchor)
      || Boolean(fixture && (onPlace(fixture.refTag, fixture.refBox) || sidedBy(fixture.authorQuote, fixture.anchor?.words) || nearPlaced(fixture.anchor)));
    rec.positionEvidence = rec.coordMode === 'incoming-direction' ? 'direction' : sided ? 'side' : 'height-only';
    if (rec.positionEvidence === 'height-only') {
      rec.sceneCoord = heightOnly(rec.sceneCoord);
      if (fixture && fixture.kind === 'light-fixture' && !onPlace(fixture.refTag, fixture.refBox) && !sidedBy(fixture.authorQuote, fixture.anchor?.words)) {
        // Only the height the portrait gave (never the default "level"); a place only with a height or an anchor (Codex x172, x174).
        fixture.sceneCoord = fixture.elevationGiven ? { bearing: null, radius: null, elevation: fixture.elevationGiven } : null;
        if (fixture.elevationGiven || fixture.anchor?.relation) fixture.positionEvidence = 'height-only';
      }
    }
    // A known source is placed (Codex x143): every sighting has its box, and the source has a place coordinate, an
    // anchor, or a fixture that has one — else it is not known enough to be the picture's or the author's. A known
    // height with no side is a place too (Codex x171): asking for more made the portrait guess a side.
    if (evidence !== 'inferred') {
      if (rec.seenIn.some((v) => !v.refBox)) throw new ShotMapError(`portrait: source ${localId} has a sighting without its refBox`);
      const obj = fixture;
      const at = (o) => Boolean(o && (placed(o.sceneCoord, 'position') || onPlace(o.refTag, o.refBox) || o.positionEvidence === 'height-only'));
      const anchored = (a) => Boolean(a?.relation && a.objectId && at(objects.find((x) => x.id === a.objectId)));
      const knownHeight = rec.positionEvidence === 'height-only' && Boolean(rec.sceneCoord?.elevation || rec.anchor?.relation);
      // The sun, the sky or the moon is a direction, not a place (dry run 11.12: "noon on a sunny street" failed the
      // portrait): with no side said or seen, its direction is the director's for the shot.
      const skyLike = rec.coordMode === 'incoming-direction' && /\b(?:sun|sky|moon|daylight)\b/i.test(rec.kind);
      if (!skyLike && !placed(rec.sceneCoord, rec.coordMode) && !knownHeight && !anchored(rec.anchor) && !(obj && (at(obj) || anchored(obj.anchor)))) throw new ShotMapError(`portrait: source ${localId} (${rec.kind}) has no place: give its sceneCoord, an anchor, or its fixture object with a place`);
    }
    if (evidence === 'reference') {
      if (!rec.seenIn.some((v) => v.observedState)) throw new ShotMapError(`portrait: source ${localId} has a reference-observed state but no reference sighting with that state`);
      if (!rec.seenIn.some((v) => v.observedState === state)) throw new ShotMapError(`portrait: source ${localId} is "${state}" by the picture, but no sighting shows it ${state} (an author change of state needs stateEvidence "author")`);
    }
    rec.state = state;
    rec.stateAuthority = evidence === 'author' ? 'author' : evidence === 'reference' ? 'reference-observed' : 'inferred-uncertain';
    rec.renderPolicy = evidence === 'inferred' ? 'result-only' : 'source-and-results';
    rec.refTag = rec.seenIn[0]?.tag || null;
    rec.refBox = rec.seenIn[0]?.refBox || null;
    rec.coordKey = rec.sceneCoord ? `${rec.sceneCoord.bearing}|${rec.sceneCoord.elevation}` : '';
    rec.cls = sourceClass(rec.kind);
    return rec;
  });
  // Every author state claim through the one resolver (Codex x149): the quote names it, one thing for a singular, the
  // whole set for a plural, and its words agree with the state.
  for (const r of sources.filter((x) => x.stateAuthority === 'author')) {
    const n = nameCandidates(r.authorQuote, sources, objects);
    if (!n.set.includes(r)) throw new ShotMapError(`portrait: source ${r.localId} (${r.kind}) is set by the author, but "${str(r.authorQuote, 60)}" does not name it`);
    if (!n.plural && n.set.length > 1) throw ambiguous(r.authorQuote, n.set);
    const claimed = n.set.filter((x) => x.stateAuthority === 'author' && sameWords(x.authorQuote, r.authorQuote));
    if (n.plural && !sameSet(claimed, n.set)) throw new ShotMapError(`portrait: "${str(r.authorQuote, 60)}" sets every one of ${n.set.map((x) => x.localId).join(', ')} — give each the same author claim`);
    const pol = polarityOf(r.authorQuote);
    if (pol && pol !== r.state) throw new ShotMapError(`portrait: source ${r.localId}: the author's words "${str(r.authorQuote, 60)}" say ${pol}, not ${r.state}`);
    delete r.genericClaim;
  }
  // Every light fixture of the place is a source record (Codex x144): a lamp object without its source would vanish
  // from the light inventory.
  // And the other way (Codex x146): a source the author or a picture gives, other than the sun and the sky, is bound to
  // its own object — never a visible lamp that downstream treats as having no fixture.
  const loose = sources.filter((x) => x.renderPolicy !== 'result-only' && !naturalClass(x.kind) && !(x.objectId && objects.some((o) => o.id === x.objectId && o.evidence !== 'inferred')));
  if (loose.length) throw new ShotMapError(`portrait: sources without their object: ${loose.slice(0, 4).map((x) => `${x.localId} (${x.kind})`).join(', ')} — give each its objectLocalId (the lamp, window, screen… object)`);
  // A known fixture stays bound to a source that is on or off (Codex x145): a visible lamp whose state is unknown is not
  // turned into an unrelated inferred light.
  // A fixture seen in a picture has a state the picture shows; a fixture only the author names may have a source whose
  // state stays uncertain (dry run 9.12, U1: "under the yellow street lamps" with no picture).
  const unlit = objects.filter((o) => o.kind === 'light-fixture' && (o.evidence === 'reference' ? !sources.some((x) => x.objectId === o.id && x.renderPolicy !== 'result-only') : o.evidence === 'author' && !sources.some((x) => x.objectLocalId === o.localId)));
  if (unlit.length) throw new ShotMapError(`portrait: light-fixture objects without a source that is on or off: ${unlit.slice(0, 4).map((o) => `${o.localId} (${o.name})`).join(', ')} — give each its source, "on" or "off" as the author or the picture shows it`);
  // The same physical source twice (same kind, fixture and sighting) is a duplicate, not two sources.
  const physical = new Set();
  // A repeated record of the same physical source is kept once (noted), not a failure of the whole pass (9.12 dry run:
  // several "glass highlights" with no box failed scene A).
  const dupNotes = [];
  const dupOf = new Map();
  for (let i = sources.length - 1; i >= 0; i -= 1) {
    const x = sources[i];
    const k = `${x.cls}|${x.objectId || ''}|${x.refTag || ''}|${JSON.stringify(x.refBox)}|${x.objectId ? '' : x.coordKey}`;
    const y = sources.find((z, j) => j < i && `${z.cls}|${z.objectId || ''}|${z.refTag || ''}|${JSON.stringify(z.refBox)}|${z.objectId ? '' : z.coordKey}` === k);
    if (y) {
      // Only a compatible repeat is merged (same state and authority); a conflicting one is refused (Codex x137).
      if (y.state !== x.state || y.stateAuthority !== x.stateAuthority) throw new ShotMapError(`portrait: ${x.localId} and ${y.localId} describe one source with different states`);
      if (['colour', 'hardness', 'size', 'renderPolicy'].some((f) => (y[f] || null) !== (x[f] || null)) || canonicalKind(x.kind, x.cls) !== canonicalKind(y.kind, y.cls) || (x.anchor?.objectId || null) !== (y.anchor?.objectId || null)) throw new ShotMapError(`portrait: ${x.localId} and ${y.localId} describe one source differently`);
      for (const v of x.seenIn || []) if (!y.seenIn.some((w) => w.tag === v.tag && JSON.stringify(w.refBox) === JSON.stringify(v.refBox))) y.seenIn.push(v);
      // Two readings of how it gives light that disagree: neither is trusted (Codex x161).
      if ((x.family || 'unknown') !== (y.family || 'unknown')) { y.family = 'unknown'; y.familyEvidence = null; }
      if ((x.apertureSize || null) !== (y.apertureSize || null)) y.apertureSize = null;
      dupNotes.push(`${x.localId} (${x.kind}) repeats another source; kept once`); dupOf.set(x.localId, y); sources.splice(i, 1);
    }
  }
  const srcRank = ranks(sources, (s) => `${s.cls}|${s.objectId || ''}|${s.refTag || ''}|${s.objectId ? '' : s.coordKey}`, (s) => s.refBox);
  for (const s of sources) {
    // State and free names are not part of the identity: switching a lamp off, or calling it another name, keeps its id.
    s.id = stableId('light', { cls: s.cls, object: s.objectId, tag: s.refTag, direction: s.objectId ? null : s.coordKey, rank: srcRank.get(s) });
  }
  const sids = new Set();
  for (const s of sources) { if (sids.has(s.id)) throw new ShotMapError(`portrait: two light sources have the same identity (${s.kind})`); sids.add(s.id); }
  // Groups keep every member (rendering as one phrase never merges sources).
  if (Array.isArray(raw.groups) && raw.groups.length > 12) throw new ShotMapError('portrait: more than 12 groups');
  const groupsRaw = Array.isArray(raw.groups) ? raw.groups : [];
  const srcId = new Map(sources.map((s) => [s.localId, s.id]));
  for (const [loc, kept] of dupOf) srcId.set(loc, kept.id);
  const groups = groupsRaw.map((g) => {
    const members = [...new Set((Array.isArray(g?.members) ? g.members : []).map((m) => srcId.get(str(m, 40))))];
    if (members.some((m) => !m)) throw new ShotMapError(`portrait: group ${str(g?.localId, 40)} has an unknown member`);
    if (members.length < 2) return null;
    const sorted = [...members].sort();
    return { localId: str(g?.localId, 40) || null, id: stableId('light-group', sorted), memberIds: sorted, renderAsOnePhrase: g?.renderAsOnePhrase !== false };
  }).filter(Boolean);
  const gseen = new Set();
  for (const g of groups) { if (gseen.has(g.id)) throw new ShotMapError('portrait: the same group twice'); gseen.add(g.id); }
  for (const s of sources) {
    const gs = groups.filter((x) => x.memberIds.includes(s.id));
    if (gs.length > 1) throw new ShotMapError(`portrait: source ${s.localId} is in two groups`);
    s.groupId = gs[0]?.id || null;
  }
  // "X is the only light" (Codex x137 blocker 1; Denis 9.12): the named sources light this shot; every other known
  // source keeps its physical state (a street lamp outside still burns) but its light does not reach this shot.
  const ex = raw.authorExclusive && typeof raw.authorExclusive === 'object' ? raw.authorExclusive : null;
  const said = EXCLUSIVE.test(String(typed));
  if (said && !ex) throw new ShotMapError('the author says which light is the only light: give "authorExclusive": {"quote": the exact words, "sourceLocalIds": [the localIds of the sources the author keeps]}');
  let exclusive = null;
  if (ex) {
    const span = authorSpan(typed, str(ex.quote, 200), 'authorExclusive');
    const quote = String(typed).slice(span.start, span.end);
    if (!EXCLUSIVE.test(quote)) throw new ShotMapError(`authorExclusive: "${str(quote, 80)}" does not say that some light is the only light — give null unless the author says so`);
    const named = new Set((Array.isArray(ex.sourceLocalIds) ? ex.sourceLocalIds : []).map((x) => srcId.get(str(x, 40))));
    if (!named.size || named.has(undefined)) throw new ShotMapError('authorExclusive must list the localIds of the sources the author keeps');
    // Each kept source must be what the quote names (whole-word kind aliases); a plural keeps every source of that kind.
    // A bare "lamp(s)"/"light(s)" counts only when the quote names no specific kind (Codex x139).
    const q = quote.toLowerCase();
    const keptNow = sources.filter((x) => named.has(x.id));
    const kinds = mentionedKinds(q);
    // One naming rule for state claims and "only light" (Codex x147): the quote names the source itself (its kind
    // alias or a word of it or its object), or — only when it names nothing specific — a generic noun whose own
    // candidates include it.
    const n = nameCandidates(quote, sources, objects);
    for (const x of keptNow) if (!n.set.includes(x)) throw new ShotMapError(`authorExclusive: "${str(quote, 80)}" does not name ${x.localId} (${x.kind})`);
    // A generic noun: singular keeps its one candidate; plural keeps every candidate (Codex x148).
    if (!n.plural && n.set.length > 1) throw ambiguous(quote, n.set);
    if (n.plural && !sameSet(keptNow, n.set)) throw new ShotMapError(`authorExclusive: "${str(quote, 80)}" keeps every source it names: ${n.set.map((x) => x.localId).join(', ')}`);
    const plural = /\b[a-z]+(?:s|es)\b\s+(?:are|alone|light)\b|\bthe\s+\w+\s+\w*s\b|\S+ы\b|\S+и\b/i.test(q) && !/\bis the only\b/i.test(q);
    if (plural) for (const x of sources) if (!named.has(x.id) && x.state !== 'uncertain' && keptNow.some((k) => k.cls === x.cls && canonicalKind(k.kind, k.cls) === canonicalKind(x.kind, x.cls))) throw new ShotMapError(`authorExclusive: the quote uses a plural — keep ${x.localId} (${x.kind}) as well`);
    exclusive = { quote, span, sourceIds: [...named].sort() };
    // A plural set the author keeps ("the pendant lamps") is one group, so it is said as one phrase (Codex x140).
    const sameKind = keptNow.filter((k) => !k.groupLocalId).length > 1 && new Set(keptNow.map((k) => canonicalKind(k.kind, k.cls))).size === 1;
    if (sameKind && !groups.some((g) => keptNow.every((k) => g.memberIds.includes(k.id)))) {
      for (const g of groups) { g.memberIds = g.memberIds.filter((m) => !named.has(m)); g.id = stableId('light-group', g.memberIds); }
      for (let i = groups.length - 1; i >= 0; i -= 1) if (groups[i].memberIds.length < 2) groups.splice(i, 1);
      const ids2 = [...named].sort();
      groups.push({ localId: null, id: stableId('light-group', ids2), memberIds: ids2, renderAsOnePhrase: true });
      for (const x of sources) x.groupId = named.has(x.id) ? groups[groups.length - 1].id : (groups.find((g) => g.memberIds.includes(x.id) && g.memberIds.length > 1)?.id || null);
    }
    // A deliberate cut, not physics: the source may well reach the shot; the author chose to keep its light out (like a
    // flagged window on set). Recorded as a cut, never as "does not reach" (Denis 9.12).
    for (const x of sources) if (!named.has(x.id)) { x.excludedByAuthor = true; x.cut = 'author'; x.noReachReason = `cut on purpose by the author ("${exclusive.quote}") — not a physical no-reach`; }
  }
  const portrait = {
    version: PORTRAIT_VERSION,
    exclusive,
    place: { insideOutside: pick(place.insideOutside, ['interior', 'exterior', 'mixed'], null), scale: str(place.scale, 30) || null,
      // The object that is the place itself (its walls and surroundings) — the background of any shot (Codex x148).
      objectId: (() => { const l = str(place.objectLocalId, 40); if (!l) throw new ShotMapError('portrait: place.objectLocalId is missing — the place itself is one architecture object'); const id = objId.get(l); const o = objects.find((x) => x.localId === l); if (!id || o?.kind !== 'architecture') throw new ShotMapError('portrait: place.objectLocalId must be an architecture object of this portrait'); return id; })(),
      basis: (() => {
        const b = place.basis && typeof place.basis === 'object' ? place.basis : null;
        if (!b) return null;
        const from = str(b.fromObjectLocalId, 40); const to = str(b.toObjectLocalId, 40);
        if ((from && !objId.get(from)) || (to && !objId.get(to))) throw new ShotMapError('portrait: the place basis names an unknown object');
        return { fromObjectId: objId.get(from) || null, toObjectId: objId.get(to) || null, confidence: num(b.confidence) };
      })() },
    objects: objects.map(({ coordKey, ...o }) => o),
    references: (Array.isArray(raw.references) ? raw.references : []).map((r) => ({ tag: tagOk(r?.tag), viewFrom: coord(r?.viewFrom), viewLookAt: pick(r?.viewLookAt, BEARINGS, null), confidence: num(r?.confidence) })).filter((r) => r.tag),
    sources: sources.map(({ coordKey, cls, ...s }) => ({ ...s, sourceClass: cls, displayKind: null })),
    groups,
    uncertainties: [...(Array.isArray(raw.uncertainties) ? raw.uncertainties : []).map((u) => str(u, 160)).filter(Boolean).slice(0, 12), ...dupNotes],
  };
  assignDisplayKinds(portrait);
  portrait.fingerprint = portraitFingerprint(portrait);
  return portrait;
}

// The words the 12.59 light plan says a source with ("two pendant lamps"): one controlled noun per group or per
// fixture pair, so a free variant ("ceiling pendant") never splits or drops the protected sentences (Codex x137 b2).
function assignDisplayKinds(p) {
  for (const s of p.sources) s.displayKind = canonicalKind(s.kind, s.sourceClass);
  // Group members share the noun of the highest canonical priority (never the input order).
  const order = (k) => { const i = CANON.findIndex(([n]) => n === k); return i < 0 ? 99 : i; };
  for (const g of p.groups || []) {
    const members = p.sources.filter((s) => s.groupId === g.id);
    const best = members.map((s) => s.displayKind).sort((a, b) => order(a) - order(b))[0];
    for (const s of members) s.displayKind = best;
  }
}

// The part of a source no later pass may change.
export const sourceCore = (s) => ({ id: s.id, kind: s.kind, objectId: s.objectId ?? s.entityId ?? null, groupId: s.groupId ?? null, state: s.state, stateAuthority: s.stateAuthority, anchor: s.anchor ? { relation: s.anchor.relation ?? null, objectId: s.anchor.objectId ?? null, words: s.anchor.words ?? null } : null });
export function portraitFingerprint(p) {
  const core = (p.sources || []).map((s) => ({ ...sourceCore(s), sceneCoord: s.sceneCoord, physical: [s.colour, s.family || null, s.apertureSize || null, s.size, ...(s.familyEvidence ? [s.familyEvidence] : [])], seenIn: s.seenIn, renderPolicy: s.renderPolicy })).sort((a, b) => a.id.localeCompare(b.id));
  return `sha256:${createHash('sha256').update(stable({ core, groups: (p.groups || []).map((g) => g.id).sort() })).digest('hex')}`;
}
// Structure only (no names): the same place features with another place noun give the same signature.
export const sourceTopologySignature = (p) => stable((p.sources || []).map((s) => [kindKey(s.kind), s.stateAuthority, s.state, Boolean(s.objectId), s.groupId ? 1 : 0, s.renderPolicy]).sort());

// Every id and local key the prompt must never contain.
// Local keys count only when they look like schema keys ("src_2", "obj12"; never "lamp").
export const internalTokens = (p) => [...new Set([
  ...[...(p.objects || []), ...(p.sources || []), ...(p.groups || [])].map((x) => x.id),
  ...[...(p.objects || []), ...(p.sources || []), ...(p.groups || [])].map((x) => x.localId).filter((x) => x && /^[a-z]{1,6}_?\d+$/i.test(x) && x.length >= 3),
].filter(Boolean))];

// --- Projection into the analysis the director and resolver already read --------------------------------------------
// Objects become scene entities (their durable ids); known sources become emitters. An inferred, uncertain source is an
// emitter with no entity (result-only): the guard, the visible-source list and the writer never name it as a fixture.
// The portrait for THIS shot (Denis 11.12, Codex x230 P0): a state seen in a picture describes that picture; the
// director gives a source's state for this shot where the author's time or light differs. Identity, object, anchor and
// place never change; the author's own state never changes; what the picture showed is kept as observedState.
export function withShotStates(p, raw) {
  const list = (Array.isArray(raw) ? raw : []).filter((r) => r && typeof r === 'object');
  // One record for every source seen or named (Codex x232): an omission cannot keep a picture's state by silence.
  const due = (p.sources || []).filter((s) => s.renderPolicy !== 'result-only' && s.state !== 'uncertain');
  const given = new Set(list.map((r) => str(r.sourceId, 80)));
  const missing = due.filter((s) => !given.has(s.id));
  if (missing.length) throw new ShotMapError(`shotSourceStates: give the state in this shot of every source — missing ${missing.slice(0, 6).map((s) => `${s.id} (${s.kind})`).join(', ')}`);
  if (given.size !== list.length) throw new ShotMapError('shotSourceStates: one record per source');
  if (!list.length) return { portrait: p, changed: [] };
  const g = JSON.parse(JSON.stringify(p));
  const changed = [];
  for (const r of list) {
    const id = str(r.sourceId, 80);
    const s = g.sources.find((x) => x.id === id);
    if (!s) throw new ShotMapError(`shotSourceStates: ${id || '(no id)'} is not a SCENE PORTRAIT source — use the portrait's source ids`);
    // A result-only (uncertain) source has no state of its own to give: its record is ignored.
    if (s.renderPolicy === 'result-only' || s.state === 'uncertain') continue;
    // The sun, sky or moon with no direction gets the director's direction for this shot (dry run 11.12: "noon on a
    // sunny street" had no side for its light at all). Never over a direction the author or a picture gave.
    const skyLike = s.coordMode === 'incoming-direction' && /\b(?:sun|sky|moon|daylight)\b/i.test(s.kind);
    if (skyLike && !s.sceneCoord?.bearing && String(r.state || '').trim() === 'on') {
      const d = r.direction && typeof r.direction === 'object' ? r.direction : null;
      const b = BEARINGS.includes(d?.bearing) && d.bearing !== 'centre' ? d.bearing : null;
      if (!b) throw new ShotMapError(`shotSourceStates: ${id} (${s.kind}) has no direction in this scene — give "direction": {"bearing": one of ${BEARINGS.filter((x) => x !== 'centre').join(', ')}, "elevation": "low|level|high"} for this shot`);
      s.sceneCoord = { ...(s.sceneCoord || {}), bearing: b, radius: s.sceneCoord?.radius || 'infinite', elevation: ['low', 'level', 'high'].includes(d.elevation) ? d.elevation : s.sceneCoord?.elevation || 'high' };
      s.directionBy = 'director-shot';
      s.directionNote = `${s.displayKind || s.kind} from ${b}`;
    } else if (r.direction) throw new ShotMapError(`shotSourceStates: ${id} — a direction only for a sun or sky with none`);
    const st = String(r.state || '').trim();
    if (!['on', 'off'].includes(st)) throw new ShotMapError(`shotSourceStates: ${id} state must be on or off`);
    const colour = str(r.colour, 40);
    // The author's own state never changes, nor its authority (Codex x233): a row for it only repeats it.
    if (s.stateAuthority === 'author') { if (st !== s.state) throw new ShotMapError(`shotSourceStates: ${id} (${s.kind}) — the author set its state; it cannot change`); continue; }
    if (st === s.state && !colour) continue;
    if (s.excludedByAuthor && st === 'on') throw new ShotMapError(`shotSourceStates: ${id} (${s.kind}) is kept out of this shot by the author`);
    s.observedState = s.state;
    s.state = st;
    if (colour) s.colour = colour;
    s.stateAuthority = 'director-shot';
    s.shotStateReason = str(r.reason, 140) || null;
    if (st === 'off') s.noReachReason = 'off';
    changed.push({ id, kind: s.displayKind || s.kind, from: s.observedState, to: st, colour: colour || null });
  }
  return { portrait: g, changed };
}

export function portraitScene(p) {
  const srcLabel = (ev) => (ev === 'author' ? 'user-text' : ev === 'reference' ? 'reference-observation' : 'astra-inference');
  const entities = p.objects.map((o) => ({
    id: o.id, kind: o.kind, names: [o.name, ...o.aliases], sceneCoord: o.sceneCoord || undefined, surfaceIds: o.surfaces, referenceTags: o.refTag ? [o.refTag] : [],
    refTag: o.refTag, refBox: o.refBox, anchor: o.anchor?.words || null, source: srcLabel(o.evidence),
  }));
  const emitters = p.sources.map((s) => ({
    id: s.id, entityId: s.renderPolicy === 'result-only' ? null : s.objectId, kind: s.displayKind || s.kind, coordMode: s.coordMode, sceneCoord: s.sceneCoord || undefined,
    // A source the author keeps out of this shot's light is off for the shot's light logic (its physical state stays in
    // the portrait and the contract).
    state: s.state === 'off' || s.excludedByAuthor ? 'off' : 'on', colour: s.colour, hardness: null, family: s.family || 'unknown', apertureSize: s.apertureSize || null, size: s.size, anchor: s.anchor?.words || null,
    source: s.stateAuthority === 'author' ? 'user-text' : s.stateAuthority === 'reference-observed' ? 'reference-observation' : 'astra-inference',
  }));
  return { entities, emitters };
}

// Puts the portrait into the director's raw answer before it is normalized: portrait entities replace the director's
// own records with the same id, its other entities (things the author names in the shot that are not place or light)
// stay, and the emitters are exactly the portrait's sources — the director cannot add, drop or re-anchor a source.
export function applyPortrait(rawAnalysis, p) {
  if (!rawAnalysis || typeof rawAnalysis !== 'object') return rawAnalysis;
  const { entities, emitters } = portraitScene(p);
  const scene = rawAnalysis.scene && typeof rawAnalysis.scene === 'object' ? rawAnalysis.scene : (rawAnalysis.scene = {});
  const pid = new Set(entities.map((e) => e.id));
  const fixtureIds = new Set(p.sources.map((s) => s.objectId).filter(Boolean));
  const own = (Array.isArray(scene.entities) ? scene.entities : []).filter((e) => e && !pid.has(String(e.id)) && e.kind !== 'light-fixture' && !fixtureIds.has(String(e.id)));
  scene.entities = [...entities, ...own];
  scene.emitters = emitters;
  if (p.place?.objectId) scene.environment = { ...(scene.environment && typeof scene.environment === 'object' ? scene.environment : {}), placeObjectId: p.place.objectId };
  if (p.place?.basis?.fromObjectId && p.place.basis.toObjectId) scene.basis = { axis: { fromAnchorId: p.place.basis.fromObjectId, toAnchorId: p.place.basis.toObjectId, confidence: p.place.basis.confidence } };
  return rawAnalysis;
}

// The compact portrait the director reads (ids, names, positions, sources; no local ids).
// With placement (a source nobody placed, Denis 10.12): each source also says how it is placed, its colour and size.
export const portraitForDirector = (p, { placement = false, placeIds = null } = {}) => ({
  place: p.place,
  objects: p.objects.map((o) => ({ id: o.id, kind: o.kind, name: o.name, sceneCoord: o.sceneCoord, anchor: o.anchor ? { relation: o.anchor.relation, objectId: o.anchor.objectId, words: o.anchor.words } : null, evidence: o.evidence, refTag: o.refTag })),
  sources: p.sources.map((s) => ({ id: s.id, kind: s.kind, objectId: s.objectId, state: s.state, stateAuthority: s.stateAuthority, anchor: s.anchor ? { relation: s.anchor.relation, objectId: s.anchor.objectId, words: s.anchor.words } : null, sceneCoord: s.sceneCoord, renderPolicy: s.renderPolicy, groupId: s.groupId, ...(placement ? { positionEvidence: s.positionEvidence || null, coordMode: s.coordMode || null, colour: s.colour || null, size: s.size || null, family: s.family || 'unknown', familyEvidence: s.familyEvidence || null, needsPlacement: Boolean(placeIds?.has(s.id)) } : {}) })),
  groups: p.groups.map((g) => ({ id: g.id, memberIds: g.memberIds })),
});

// The light department's account of every source (spec step 2): a source that is on lights something in this plan or
// has a reason why its light does not reach the shot; a source that is off lights nothing; ids must be the portrait's.
// Throws ShotMapError (the department is asked once more, then fails). Returns { [sourceId]: noReachReason|null }.
export function checkCoverage(rawPlan, plan, portrait, { kb = false, doubts = null } = {}) {
  if (!portrait) return {};
  const ids = new Set(portrait.sources.map((s) => s.id));
  const problems = [];
  for (const c of Array.isArray(rawPlan?.contributions) ? rawPlan.contributions : []) {
    for (const k of ['emitterId', 'motivationEmitterId']) { const v = c?.[k]; if (v && !ids.has(String(v))) problems.push(`${k} "${str(String(v), 40)}" is not a source id of sourceGraph`); }
  }
  const cov = new Map();
  for (const e of Array.isArray(rawPlan?.sourceCoverage) ? rawPlan.sourceCoverage : []) {
    const id = String(e?.emitterId || '');
    if (!ids.has(id)) { problems.push(`sourceCoverage names "${str(id, 40)}", not a source id`); continue; }
    if (cov.has(id)) problems.push(`sourceCoverage lists ${id} twice`);
    cov.set(id, str(e?.noReachReason, 160) || null);
  }
  const used = new Set((plan?.contributions || []).map((c) => c.emitterId).filter(Boolean));
  for (const [id, why] of cov) if (why && used.has(id)) problems.push(`${id}: give it either contributions or a noReachReason, not both`);
  // An uncertain natural source (sky, sun) may give a weak result — it is never named as a fixture (Denis 9.12: an
  // evening street has its sky); any other uncertain source may only motivate an added light.
  const sky = new Set(portrait.sources.filter((s) => s.state === 'uncertain' && s.sourceClass === 'sky').map((s) => s.id));
  const uncertain = new Set(portrait.sources.filter((s) => s.state === 'uncertain' && s.sourceClass !== 'sky').map((s) => s.id));
  for (const c of Array.isArray(rawPlan?.contributions) ? rawPlan.contributions : []) {
    if (c?.emitterId && uncertain.has(String(c.emitterId))) problems.push(`${c.emitterId} is uncertain (result-only): it may only motivate an added light (motivationEmitterId of a creative-unseen contribution), never be its emitter`);
    // An inferred sky gives only weak light: soft, never the key (Denis 9.12, Codex x138).
    if (c?.emitterId && sky.has(String(c.emitterId)) && (!['fill', 'ambient', 'background'].includes(c.role) || Number(c.relativeStrength) > 0.35)) problems.push(`${c.emitterId} is an inferred sky: only weak light (role fill/ambient/background, relativeStrength ≤ 0.35)`);
  }
  const kept = new Set(portrait.exclusive?.sourceIds || []);
  for (const s of portrait.sources) {
    const why = cov.get(s.id);
    if (why && !s.excludedByAuthor && s.state !== 'off' && (why.length < 12 || /^(?:n\/?a|none|off|no|null|-|not applicable)$/i.test(why))) problems.push(`${s.id} (${s.kind}): "${why}" is not a specific reason`);
    if (kept.has(s.id) && why) problems.push(`${s.id} (${s.kind}) is the author's only light: it must light something in this shot`);
    // Every source has its own coverage row from the light department, author cuts and off sources too (Codex x140).
    if (!cov.has(s.id)) { problems.push(`sourceCoverage is missing ${s.id} (${s.kind})`); continue; }
    if (s.excludedByAuthor) { if (used.has(s.id)) problems.push(`${s.id} (${s.kind}) is kept out of this shot's light by the author`); cov.set(s.id, s.noReachReason); continue; }
    if (s.state === 'off' && String(cov.get(s.id) || '').trim().toLowerCase() === 'off') cov.set(s.id, 'off');
    if (s.state === 'off' && String(cov.get(s.id) || '').trim().toLowerCase() !== 'off') problems.push(`${s.id} (${s.kind}) is off: its noReachReason is exactly "off"`);
    if (s.state === 'uncertain' && !used.has(s.id) && !cov.get(s.id) && !(rawPlan?.contributions || []).some((c) => String(c?.motivationEmitterId || '') === s.id)) problems.push(`${s.id} (${s.kind}) is uncertain: use it, let it motivate an added light, or give a reason`);
    if (s.state === 'off' && used.has(s.id)) problems.push(`${s.id} (${s.kind}) is off but lights something`);
    if (s.state === 'on' && !used.has(s.id) && !cov.get(s.id)) problems.push(`${s.id} (${s.kind}) is on: give it a contribution or a specific noReachReason`);
  }
  // KB mode (Codex x238): only facts stop the plan (an unknown source, light from a source that is off or that the author
  // kept out); the rest is a doubt the writer weighs.
  const hard = kb ? problems.filter((p) => /not a source id|is off but lights|kept out of this shot's light by the author/.test(p)) : problems;
  if (kb && doubts) doubts.push(...problems.filter((p) => !hard.includes(p)));
  if (hard.length) throw new ShotMapError(`light plan: ${hard.slice(0, 4).join('; ')}`);
  return Object.fromEntries([...cov]);
}

// Internal ids in a written prompt (spec step 2): the reserved grammar of every namespace, plus the portrait's own
// tokens. Returns the first leak or null.
const RESERVED = /\b(?:light-group|light|object|subject|obs|contribution|addition|ref|place):[a-z0-9._-]+/i;
export function internalLeak(prompt, portrait) {
  const text = String(prompt || '');
  const r = RESERVED.exec(text);
  if (r) return r[0];
  for (const t of portrait ? internalTokens(portrait) : []) {
    const re = new RegExp(`(^|[^A-Za-z0-9_-])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_-])`);
    if (re.test(text)) return t;
  }
  return null;
}
