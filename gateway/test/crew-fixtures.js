// The café fixtures of shot-map.test.js, shared with crew.test.js.
export const LOOK = { on: true, camera: 'modern', lens: 'clean', aperture: 'f/1.4' };
export const cafe = () => ({
  authorFacts: [
    { id: 'u1', block: 'subject', original: 'the woman from @image1 in a light linen shirt', normalized: 'The woman from @image1 wears a light linen shirt.', terms: ['woman', 'linen shirt'], tags: ['@image1'] },
    { id: 'u2', block: 'action', original: 'sips her … coffee', normalized: 'She sips her coffee.', terms: ['sips', 'coffee'] },
    { id: 'u3', block: 'dialogue', original: 'Ещё кофе?', normalized: 'Ещё кофе?', verbatim: true },
  ],
  scene: {
    environment: { insideOutside: 'interior', placeType: 'café', scale: 'medium-room', timeOfDay: 'evening' },
    basis: { axis: { fromAnchorId: 'door', toAnchorId: 'counter', confidence: 0.8 } },
    entities: [
      { id: 'woman', kind: 'person', names: ['the woman'], sceneCoord: { bearing: 'centre', radius: 'contact', elevation: 'level' }, surfaceIds: ['face', 'hair'] },
      { id: 'table', kind: 'prop', names: ['the wooden table edge'], surfaceIds: ['tabletop'] },
      { id: 'shelves', kind: 'architecture', names: ['the wall shelves'] },
      { id: 'pendant', kind: 'light-fixture', names: ['the pendant lamp'], anchor: 'over the counter' },
      { id: 'window', kind: 'architecture', names: ['the arched window'], sceneCoord: { bearing: 'axis-left', radius: 'mid', elevation: 'level' } },
    ],
    emitters: [
      { id: 'lamp', entityId: 'pendant', kind: 'pendant lamp', sceneCoord: { bearing: 'axis-forward', radius: 'far', elevation: 'high' }, state: 'on', colour: 'warm', hardness: 'soft', size: 'small', anchor: 'over the counter' },
      { id: 'win', entityId: 'window', kind: 'window', sceneCoord: { bearing: 'axis-left', radius: 'mid', elevation: 'level' }, state: 'on', colour: 'cool', hardness: 'soft', size: 'area' },
    ],
    references: [{ tag: '@image1', role: 'character' }, { tag: '@image2', role: 'place', contributes: ['layout', 'materials'] }],
  },
  shot: {
    camera: { coord: { bearing: 'axis-back', radius: 'mid', elevation: 'level' }, lookAtEntityId: 'woman', shotSize: 'waist', height: 'eye level', angle: 'straight-on', behavior: 'locked-off' },
    entities: [
      { entityId: 'woman', presence: 'required', frameState: 'visible', screenRegion: 'centre', depthLayer: 'focus', readability: 'critical' },
      { entityId: 'table', presence: 'required', frameState: 'visible', screenRegion: 'lower-centre', depthLayer: 'foreground', depthRangeM: [0.6, 1.0] },
      { entityId: 'shelves', presence: 'allowed', frameState: 'unknown', screenRegion: 'centre', depthLayer: 'middle' },
      { entityId: 'pendant', presence: 'allowed', frameState: 'unknown', screenRegion: 'upper-right', depthLayer: 'far' },
      { entityId: 'window', presence: 'allowed', frameState: 'unknown', screenRegion: null, depthLayer: 'near' },
    ],
    focus: { mode: 'fixed', chosenTargetId: 'woman' },
  },
});
export const planOf = (over = {}) => ({
  intent: 'warm evening intimacy', styles: ['drama'],
  styleParameters: { contrast: { value: 'medium to high', authority: 'style', sourceStyle: 'drama', operation: 'select' } },
  contributions: [
    { id: 'c1', kind: 'direct', role: 'back', emitterId: 'lamp', targetResults: [{ entityId: 'woman', surfaceId: 'hair', effect: 'a thin warm edge along her hair and shoulder' }], hardness: 'soft' },
    { id: 'c2', kind: 'creative-unseen', role: 'key', motivationEmitterId: 'win', createsEmitter: false, targetResults: [{ entityId: 'woman', surfaceId: 'face', effect: 'soft cool light on the near side of her face' }] },
    { id: 'c3', kind: 'bounce', role: 'fill', emitterId: 'lamp', pathSurfaceIds: ['tabletop'], targetResults: [{ entityId: 'woman', surfaceId: 'face', effect: 'warm light off the pale table lifts her chin' }] },
  ],
  atmosphere: { policy: 'none', reason: 'a quiet café' }, ...over,
});
