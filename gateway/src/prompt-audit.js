// Additions audit (Denis, 6.12): the final prompt may hold only what is in the scene — the author's text or the
// reference pictures (as the text model's scene brief says) — or what the author asked for. This finds the visible
// things in the final prompt (light sources, atmosphere, people, weather) that neither the author's text nor the scene
// brief names. Run before every paid test; later also shown as a preview hint.
const TERMS = {
  light: ['lamp', 'lantern', 'bulb', 'neon', 'candle', 'chandelier', 'sconce', 'streetlamp', 'street light', 'streetlight', 'traffic light', 'headlight', 'tail light', 'fairy light', 'string light', 'christmas light', 'city light', 'screen', 'monitor', 'television', 'fire', 'fireplace', 'campfire', 'bonfire', 'flame', 'sun', 'sunlight', 'moon', 'moonlight', 'window', 'glowing disc', 'disc', 'flare', 'halation', 'spotlight', 'floodlight', 'fluorescent', 'tube', 'led', 'sign', 'practical'],
  atmosphere: ['haze', 'mist', 'fog', 'smoke', 'steam', 'dust', 'god ray', 'light ray', 'beam'],
  weather: ['rain', 'snow', 'puddle', 'wet', 'storm', 'cloud', 'overcast'],
  people: ['person', 'people', 'crowd', 'man', 'men', 'woman', 'women', 'friend', 'passer-by', 'passerby', 'pedestrian', 'waiter', 'customer', 'stranger', 'figure', 'child', 'children'],
};
// Words that look like a thing but are only the app's own wording of light or focus on existing things.
const IGNORE = [/\blights? (?:her|his|their|the|one|up|it)\b/gi, /\bsunlit\b/gi, /\bwindow-facing\b/gi, /\bno other lights?\b[^.]*/gi, /\bany window (?:stays )?dark\b/gi];

// A term the scene implies through another word (a candle has a flame; the sun gives sunlight).
const IMPLIED = { flame: ['candle', 'fire', 'fireplace', 'campfire', 'bonfire', 'lighter', 'match'], sunlight: ['sun'], sun: ['sunlight', 'sunny'], moonlight: ['moon'], moon: ['moonlight'], screen: ['monitor', 'phone', 'television', 'tv', 'laptop'], tube: ['fluorescent'], fluorescent: ['tube'] };
const norm = (s) => String(s || '').toLowerCase();
const has = (text, term) => new RegExp(`\\b${term.replace(/[-\s]/g, '[-\\s]?')}(?:e?s)?\\b`, 'i').test(text);

export function auditAdditions({ author = '', scene = '', final = '' } = {}) {
  const known = `${norm(author)}\n${norm(scene)}`;
  let text = norm(final);
  for (const re of IGNORE) text = text.replace(re, ' ');
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  const out = [];
  for (const [category, terms] of Object.entries(TERMS)) {
    for (const term of terms) {
      if (!has(text, term) || has(known, term) || (IMPLIED[term] || []).some((w) => has(known, w))) continue;
      const where = sentences.find((s) => has(s, term)) || '';
      out.push({ category, term, sentence: where.trim().slice(0, 220) });
    }
  }
  return out;
}
