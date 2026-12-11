// The fixed topic vocabulary of the Seedance knowledge base (Codex x237) and the words that suggest each topic. Used only
// to tag records and to filter a search — never to decide anything about a shot.
export const TOPICS = [
  'face-modelling', 'key-direction', 'source-logic', 'background-darkness', 'separation', 'place-from-picture', 'place-layout',
  'place-copy-risk', 'practical-in-frame', 'lamp-size-position', 'time-of-day', 'daylight', 'night-interior', 'exterior-sun',
  'optics-dof', 'optics-perspective', 'framing-shot-size', 'framing-headroom', 'composition-balance', 'composition-depth',
  'colour-grade', 'contrast-blacks', 'atmosphere', 'motion-camera', 'motion-subject', 'reference-roles', 'prompt-structure',
  'continuity-realism', 'negative-control', 'skin-texture',
];
const W = (s) => new RegExp(`\\b(?:${s})\\b`, 'i');
const SIGNS = {
  'face-modelling': W('cheek\\w*|cheekbone\\w*|modell\\w*|shadow side|half (?:of )?(?:her|his|the) face|rembrandt|loop light\\w*|split light\\w*|short light\\w*|chiaroscuro|sculpt\\w*|lit side|shadowed side|facial shadow\\w*|щек\\w*|объ[её]м лица'),
  'key-direction': W('from (?:the )?(?:left|right|above|behind|side)|frame (?:left|right)|screen-(?:left|right)|side ?light\\w*|backlight\\w*|back-lit|rim light\\w*|top light\\w*|key (?:light|side)|light direction|directional light|сбоку|сзади'),
  'source-logic': W('motivated|practical\\w*|light source\\w*|only light|single (?:lamp|source|light)|lit (?:only )?by|источник\\w*'),
  'background-darkness': W('dark(?:er)? background|background (?:falls|stays|darker|dark)|near-black|falls? (?:off|away|darker)|low[- ]key|deep shadows?|тёмн\\w* фон|фон темнее'),
  separation: W('separat\\w*|stands? (?:out|apart)|silhouett\\w*|edge light|rim\\w*|outline\\w*|отделен\\w*'),
  'place-from-picture': W('@image\\s?\\d|reference (?:image|picture)|place picture|картинк\\w* места|defines the|keeps its layout'),
  'place-layout': W('layout|behind (?:her|him) (?:at|on)|at frame (?:left|right)|counter|shelves|window wall|планировк\\w*'),
  'place-copy-risk': W('cop(?:y|ied|ies)|viewpoint|composition of the (?:image|reference)|sharp(?:ly)? (?:reproduc|copy)|копи\\w*'),
  'practical-in-frame': W('lamp\\w*|pendant\\w*|chandelier\\w*|candle\\w*|neon|bulb\\w*|lantern\\w*|ламп\\w*'),
  'lamp-size-position': W('(?:lamp|shade|fixture)[^.]{0,40}(?:size|frame|top edge|cut|cropped|upper)|top edge of the frame|headroom|ламп\\w*[^.]{0,30}кадр'),
  'time-of-day': W('morning|noon|midday|afternoon|evening|dusk|dawn|golden hour|blue hour|night|sunset|sunrise|утр\\w*|вечер\\w*|ноч\\w*|день'),
  daylight: W('daylight|sunlight|window light|overcast|sun\\b|sunny|дневн\\w*|солн\\w*'),
  'night-interior': W('night (?:interior|scene|kitchen|café|cafe|room)|at night|nighttime|evening (?:interior|café|cafe)|lamplight|ночн\\w*'),
  'exterior-sun': W('street|exterior|outdoors?|sun (?:behind|low|high)|hard sun|backlit by the sun|улиц\\w*'),
  'optics-dof': W('depth of field|bokeh|out of focus|focal plane|shallow focus|thin focus|blurr?\\w*|defocus\\w*|aperture|f/\\d|wide open|sharp(?:ly)?|focus\\w*|размыт\\w*|фокус\\w*'),
  'optics-perspective': W('wide[- ]angle|telephoto|compress\\w*|perspective|distortion|fisheye|\\d+ ?mm|lens\\w*|перспектив\\w*'),
  'framing-shot-size': W('close-up|close up|medium shot|wide shot|waist-up|full shot|extreme close|over-the-shoulder|shot size|крупн\\w*|поясн\\w*|общий план'),
  'framing-headroom': W('headroom|top edge|bottom edge|frame edge|crop\\w*|cut off|край кадра'),
  'composition-balance': W('centred|centered|symmetr\\w*|rule of thirds|off-centre|off-center|negative space|composition|balance|по центру|композиц\\w*'),
  'composition-depth': W('foreground|background|midground|layers?|depth|over the shoulder|передн\\w* план|глубин\\w*'),
  'colour-grade': W('colou?r grad\\w*|palette|teal|amber|warm tones?|cool tones?|white balance|colou?r temperature|desaturat\\w*|film stock|grain|цвет\\w*|палитр\\w*'),
  'contrast-blacks': W('contrast|deep blacks?|true black|crushed|lifted blacks?|highlights?|roll-off|clipping|exposure|high-key|low-key|контраст\\w*|чёрн\\w*|черн\\w*'),
  atmosphere: W('haze|fog|smoke|mist|steam|dust|rain|atmospher\\w*|volumetric|god rays|beams?|дымк\\w*|туман\\w*'),
  'motion-camera': W('push[- ]in|pull[- ]back|dolly|pan|tilt|tracking|handheld|locked[- ]off|static camera|crane|orbit|camera move\\w*|камер\\w* движ\\w*'),
  'motion-subject': W('turns?|walks?|looks? (?:at|up|down)|gestur\\w*|slowly|raises|sips?|moves?'),
  'reference-roles': W('@image|@video|@audio|reference\\w*|референс\\w*'),
  'prompt-structure': W('prompt|structure|order|section|template|formula|промпт\\w*'),
  'continuity-realism': W('realis\\w*|natural|lived-in|consistent|continuity|believab\\w*|реализм\\w*'),
  'negative-control': W('no subtitles|do not|don\'t|never|avoid|without|no other'),
  'skin-texture': W('skin|pores|texture|freckles|кож\\w*'),
};
export function topicsOf(text) {
  const t = String(text || '');
  return TOPICS.filter((k) => SIGNS[k]?.test(t));
}
