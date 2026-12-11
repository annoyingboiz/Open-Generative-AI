// The director's placement of a light source nobody placed (Denis 10.12, design Codex x187).
//
// When neither the author's text nor a place picture says where a source is, the portrait keeps only its height
// (positionEvidence "height-only", fix 1). The director then chooses, as a director, where it stands and whether it is
// seen in the frame — one decision, recorded with owner B and never as the author's fact. That one decision drives the
// light's direction on the face, the light book's paths, the fixture's visibility in the frame and the night template.
// The portrait itself stays unchanged (its fingerprint too); the shot's analysis and a geometry copy of the portrait
// carry the chosen place.
import { ShotMapError, BEARINGS, RADII, scenePos, inView, framedIdOf, frameDirection } from './shot-map.js';
import { FAMILIES, ATLAS } from './astra-light.js';
// What a hidden light's sentence can tell apart: a pool (contained) or light (all round).
const SPREAD = Object.fromEntries(Object.entries(ATLAS.families).map(([k, f]) => [k, f.spread]));

export const FRAME_REGIONS = ['upper-left', 'upper-centre', 'upper-right', 'left', 'right', 'edge'];
// How much of the frame a shown fixture spans (Codex x230 P3/x231: never against the head — a lamp near the camera
// looks far bigger than a head) and how high it hangs: classes of the frame, never measures.
export const FRAME_SHARES = ['small', 'quarter', 'third'];
export const PLACEABLE_FAMILIES = ['shielded-downward-emitter', 'recessed-cutoff-emitter', 'compact-bare-emitter', 'translucent-envelope-emitter', 'wall-mounted-apertured-emitter'];
const FIXTURE_KIND = /(?:^|\s)(?:lamp|light|bulb|pendant|chandelier|sconce|lantern|spotlight|downlight|lampshade)s?$/;
export const HEIGHTS = ['below-head', 'head-level', 'head-plus-near', 'head-plus-mid', 'head-plus-far'];
// The author's own words about seeing a source win over the director (Denis 10.12): "the lamp is not seen" → hidden,
// "the lamp is in the frame" → visible. Only a sentence that names the source's own kind counts.
const NOT_SEEN = /\b(?:not (?:be )?(?:seen|visible|shown|in (?:the )?(?:frame|shot|view))|out of (?:the )?(?:frame|shot|view)|off[- ](?:frame|screen|camera)|outside (?:of )?the frame|unseen|never seen|hidden from view)\b/i;
const SEEN = /\b(?:visible|in (?:the )?(?:frame|shot)|we see|is seen|are seen|seen in (?:the )?(?:frame|shot)|hangs in (?:the )?frame|in view)\b/i;
// Source-specific (Codex x207 #6): a clause names this source by its full kind or its name ("the blue lamp"); the head
// noun alone ("lamp") counts only when no other source has it. Clauses, not sentences: "the red lamp is visible; the
// blue lamp is out of frame" says both. Two clauses that disagree leave it to the director.
export function authorVisibility(typed, src, { others = [] } = {}) {
  const low = (t) => String(t || '').toLowerCase().replace(/^(?:the|a|an) /, '').trim();
  const head = low(src?.kind).split(/\s+/).pop();
  const full = [...new Set([low(src?.kind), low(src?.name)].filter((x) => x && x.includes(' ')))];
  const headShared = others.some((o) => low(o?.kind).split(/\s+/).pop() === head);
  const names = full.length ? full : [];
  if (!headShared && head && head.length >= 3) names.push(head);
  if (!names.length) return null;
  // A new clause also starts at "and/but/while/whereas" before a new subject (Codex x208 #1).
  const clauses = String(typed || '').split(/(?<=[.!?;])\s+|\n+|,?\s+(?:and|but|while|whereas)\s+(?=(?:the|a|an|its|his|her|their|this|that)\b)/i);
  const said = new Set();
  for (const t of clauses) {
    if (!names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i').test(t))) continue;
    // A clause about its light ("the lamp's light is visible on her face", "light from the lamp") says nothing about
    // seeing the lamp itself (Codex x213).
    const escN = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (names.some((n) => new RegExp(`\\b${escN(n)}(?:['’]s|s['’]|s)?\\s+(?:light|glow|beam|pool|shine|spill)\\b|\\b(?:light|glow|beam|pool|shine|spill)\\s+(?:from|of)\\s+(?:the\\s+|a\\s+|its\\s+)?${escN(n)}`, 'i').test(t))) continue;
    if (NOT_SEEN.test(t)) said.add('hidden');
    else if (SEEN.test(t)) said.add('visible');
  }
  return said.size === 1 ? [...said][0] : null;
}
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// The sources that need the director's place: on (not uncertain, Codex x188), placed by nothing but their height, not a
// sun or sky direction.
// Every source the director could have to place in some shot, whatever its state (Codex x232: the state of THIS shot is
// the director's, decided in the same answer as the placement).
export function placementCandidates(portrait) {
  return needsPlacement({ ...portrait, sources: (portrait?.sources || []).map((s) => (s.state === 'off' && !s.excludedByAuthor && s.stateAuthority !== 'author' ? { ...s, state: 'on' } : s)) });
}
export function needsPlacement(portrait) {
  // Only a thing in the place (a fixture object) is placed: the sun, the sky or the moon have no object (Codex x195).
  // ... and only a fixture a crew hangs or mounts (Codex x212): a window, screen, sign or fire is not placed by the
  // director — by its known family, else by its kind's head noun.
  const fixtureLike = (s) => (s.family && s.family !== 'unknown' && ['author', 'reference'].includes(s.familyEvidence) ? PLACEABLE_FAMILIES.includes(s.family) : FIXTURE_KIND.test(String(s.kind || '').toLowerCase().trim()));
  return (portrait?.sources || []).filter((s) => s.objectId && s.positionEvidence === 'height-only' && s.coordMode !== 'incoming-direction' && s.state === 'on' && !s.excludedByAuthor && fixtureLike(s));
}

// Normalises the director's raw lightPlacements against the portrait. Throws ShotMapError (the director is asked once
// more) when a needed source has no valid record. Each record (owner B, never the author's fact): the place, the
// fixture's family when the portrait does not know it, how big it looks against the head, how high it hangs over the
// head, and whether it is seen (visible, with its place in the frame) or kept out (hidden: then it is never named,
// only its light is said — Denis 10.12). The author's words about seeing it win.
export function normalizePlacements(raw, portrait, { typed = '', problemsFirst = false } = {}) {
  const need = needsPlacement(portrait);
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const problems = [];
  // A record for any other source is refused too (Codex x206 #7): the instruction says "and for no other source".
  const needIds = new Set(need.map((x) => x.id));
  const offIds = new Set(placementCandidates(portrait).map((x) => x.id).filter((id) => !needIds.has(id)));
  for (const r of list) if (!needIds.has(String(r?.sourceId || '')) && !offIds.has(String(r?.sourceId || ''))) problems.push(`${String(r?.sourceId || '?').slice(0, 40)} is not marked needsPlacement: give no record for it`);
  // Nothing to place: a stray record is still refused (Codex x233), else none.
  if (!need.length) { if (problems.length) throw new ShotMapError(`lightPlacements: give a record only for a source marked needsPlacement true — ${problems.slice(0, 4).join('; ')}`); return []; }
  need.forEach((src, k) => {
    const recs = list.filter((x) => String(x?.sourceId || '') === src.id);
    if (!recs.length) { problems.push(`${src.id} (${src.kind}) has no record`); return; }
    if (recs.length > 1) { problems.push(`${src.id} has ${recs.length} records — give one`); return; }
    const r = recs[0];
    const bearing = BEARINGS.includes(r?.coord?.bearing) ? r.coord.bearing : null;
    const radius = RADII.includes(r?.coord?.radius) && r.coord.radius !== 'infinite' ? r.coord.radius : null;
    if (!bearing || (bearing !== 'centre' && !radius)) { problems.push(`${src.id} needs coord.bearing and coord.radius`); return; }
    const mode = ['hidden', 'visible'].includes(String(r?.visibility?.mode || '').toLowerCase()) ? String(r.visibility.mode).toLowerCase() : null;
    if (!mode) { problems.push(`${src.id} needs visibility.mode hidden or visible`); return; }
    const fixtureName = src.objectId ? (portrait.objects || []).find((o) => o.id === src.objectId)?.name : null;
    const forced = authorVisibility(typed, { kind: src.kind, name: fixtureName }, { others: (portrait.sources || []).filter((o) => o.id !== src.id) });
    if (forced && forced !== mode) { problems.push(`${src.id} visibility is ${forced} by the author's words`); return; }
    const inFrame = mode === 'visible';
    if (inFrame && src.renderPolicy === 'result-only') { problems.push(`${src.id} is result-only and is never seen in the frame`); return; }
    const region = inFrame ? (FRAME_REGIONS.includes(r?.visibility?.region) ? r.visibility.region : null) : null;
    if (inFrame && !region) { problems.push(`${src.id} is visible but has no visibility.region`); return; }
    if (!inFrame && r?.visibility?.region) { problems.push(`${src.id} is hidden: give no visibility.region`); return; }
    const frameShare = inFrame ? (FRAME_SHARES.includes(r?.frameShare) ? r.frameShare : null) : null;
    const heightVsHead = HEIGHTS.includes(r?.heightVsHead) ? r.heightVsHead : null;
    if (!heightVsHead) { problems.push(`${src.id} needs heightVsHead`); return; }
    if (inFrame && !frameShare) { problems.push(`${src.id} is visible: give frameShare ${FRAME_SHARES.join(', ')}`); return; }
    if (!inFrame && r?.frameShare) { problems.push(`${src.id} is hidden: give no frameShare`); return; }
    // The family: the portrait's when it knows it (the author's words or a picture); the director's only when it does not.
    // Known only with its evidence: the author's words or a picture (Codex x209 #2: a family with no evidence is a guess).
    const known = src.family && src.family !== 'unknown' && ['author', 'reference'].includes(src.familyEvidence);
    const fam = r?.family == null || r.family === '' ? null : String(r.family);
    if (known && fam) { problems.push(`${src.id} family is ${src.family} (the portrait's): give family null`); return; }
    // A fixture the director chooses is one a crew hangs or mounts (Codex x206 #5): each has its own visible wording.
    if (!known && (!fam || !PLACEABLE_FAMILIES.includes(fam))) { problems.push(`${src.id} family is unknown: give one of ${PLACEABLE_FAMILIES.join(', ')}`); return; }
    // Its height is the portrait's: the source's own, else its fixture's (Codex x188 #5) — one value for every consumer.
    const fixture = src.objectId ? (portrait.objects || []).find((o) => o.id === src.objectId) : null;
    const elevation = src.sceneCoord?.elevation || fixture?.sceneCoord?.elevation || null;
    // A colour only where the portrait has none: the director's choice, never over the author's or a picture's.
    const colour = src.colour ? null : (str(r?.colour, 40).toLowerCase() || null);
    out.push({ id: `PL${k + 1}`, sourceId: src.id, objectId: src.objectId || null, kind: src.kind, coord: { bearing, radius: bearing === 'centre' ? null : radius, elevation },
      frame: { inFrame, region }, visibility: { mode, by: forced ? 'author' : 'B' }, family: known ? null : fam, fixtureFamily: known ? src.family : fam, fixtureColour: src.colour || colour || null, frameShare, heightVsHead,
      colour, reason: str(r?.reason, 200) || null, owner: 'B', provenance: 'director-decision' });
  });
  // The rule first: the retry text is cut to its first characters (x198).
  // KB mode: the specific problems first, so the retry (cut to its first characters) says what to fix (EV dry run 11.12).
  if (problems.length && problemsFirst) throw new ShotMapError(`lightPlacements: ${problems.slice(0, 4).join('; ')} (one record for every source marked needsPlacement true and no other; visibility.mode and heightVsHead always, frameShare when visible, family only when unknown)`);
  if (problems.length) throw new ShotMapError(`lightPlacements: give one record for every source marked needsPlacement true, and for no other source; visibility.mode and heightVsHead always, frameShare when visible, family only when the source's family is unknown — ${problems.slice(0, 4).join('; ')}`);
  return out;
}

// Puts the placements into the shot's analysis: the emitter and its fixture take the chosen place, the fixture's shot
// record follows the frame decision, and an unplaced subject stands at the centre of the director's staging (the basis
// the camera and the placements share). Never touches a source the author or a picture placed.
export function applyPlacements(an, placements) {
  if (!placements?.length) return an;
  const framedId = framedIdOf(an); // once, before any record changes (the resolver's own rule, Codex x193)
  // Every later reader (departments, light directions) finds the subject by the camera's target: with a placement it is
  // set to the framed subject when B left it empty, so all of them agree with the resolver (Codex x194).
  if (an.shot?.camera && !an.shot.camera.lookAtEntityId && framedId) an.shot.camera.lookAtEntityId = framedId;
  for (const pl of placements) {
    const em = an.scene.emitters.find((m) => m.id === pl.sourceId);
    if (!em) continue;
    const c = { bearing: pl.coord.bearing, radius: pl.coord.radius, elevation: pl.coord.elevation };
    em.sceneCoord = c; em.placementId = pl.id; em.frame = pl.frame;
    em.placed = { mode: pl.visibility.mode, region: pl.frame.region, family: pl.fixtureFamily || pl.family, frameShare: pl.frameShare, heightVsHead: pl.heightVsHead };
    if (pl.colour && !em.colour) { em.colour = pl.colour; em.colourBy = 'director'; }
    if (pl.objectId) {
      const ent = an.scene.entities.find((e) => e.id === pl.objectId);
      if (ent) { ent.sceneCoord = { ...c }; ent.placementId = pl.id; }
      const sh = (an.shot.entities || []).find((x) => x.entityId === pl.objectId);
      // The author's word wins: a forbidden fixture stays out, a required one is in (Codex x188 #4, x189).
      // Its depth in the shot follows the chosen place (Codex x191): in front of the subject or how far beyond it.
      const subjAt = an.scene.entities.find((e) => e.id === framedId)?.sceneCoord || null;
      const layer = depthLayerOf(c, an.shot?.camera?.coord, subjAt);
      if (sh && layer && pl.objectId !== framedId) { sh.depthLayer = layer; delete sh.depthRangeM; } // a framed fixture keeps its focus
      if (sh && sh.presence === 'required') sh.frameState = 'visible';
      else if (sh && sh.presence !== 'forbidden') {
        sh.frameState = pl.frame.inFrame ? 'visible' : 'offFrame';
        sh.screenRegion = pl.frame.inFrame ? pl.frame.region : null;
      }
    }
  }
  const subj = an.scene.entities.find((e) => e.id === framedId);
  if (subj && !subj.sceneCoord?.bearing) { subj.sceneCoord = { bearing: 'centre', radius: null, elevation: subj.sceneCoord?.elevation || 'level' }; subj.stagedBy = 'director'; }
  return an;
}

// The depth layer of a placed thing seen from a placed camera (subject at the centre): nearer than the subject →
// foreground; beyond it → near / middle / far by how far beyond. Unknown camera → null (the record stays as it was).
export function depthLayerOf(coord, camCoord, subject = null) {
  const placed = (q) => Boolean(q?.bearing && (q.bearing === 'centre' || q.radius));
  // A camera or a place without its distance is not a place (Codex x192): the record stays as it was.
  if (!placed(coord) || !placed(camCoord) || camCoord.bearing === 'centre' || (subject?.bearing && !placed(subject))) return null;
  const c = scenePos(camCoord);
  const p = scenePos(coord);
  const sp = subject?.bearing ? scenePos(subject) : [0, 0];
  const v = [sp[0] - c[0], sp[1] - c[1]];
  const len = Math.hypot(...v);
  if (len < 1e-6) return null;
  const along = ((p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1]) / len - len; // beyond the subject along the view, m
  if (along < -0.3) return 'foreground';
  return along < 1.5 ? 'near' : along < 5 ? 'middle' : 'far';
}

// A placement seen in the frame has to stand in front of the camera (Codex x191): one clearly beside or behind it is
// refused and the director is asked again. The exact frame edge stays the resolver's (its own field of view).
export function checkPlacementView(an, placements) {
  const cam = an.shot?.camera?.coord;
  const subj = an.scene.entities.find((e) => e.id === framedIdOf(an))?.sceneCoord || null;
  // A placed light needs a placed camera: its side on the face is read from the camera (Codex x208 #2).
  if ((placements || []).length && (!cam?.bearing || cam.bearing === 'centre' || !cam.radius)) throw new ShotMapError('lightPlacements: shot.camera.coord needs a bearing and a distance (not centre) when a light is placed — the side of its light on the face is read from the camera');
  if (!cam?.radius) return;
  // Shown = the director's choice, or the author's "required" that applyPlacements turned visible (Codex x225 #2, x226 #4):
  // every visibility check below uses it; the region falls back to the required entity's own.
  // The author's "forbidden" wins: never shown (Codex x228 #1).
  const shotOf = (pl) => (an.shot?.entities || []).find((x) => x.entityId === pl.objectId) || null;
  const shownNow = (pl) => { const sh = shotOf(pl); if (sh?.presence === 'forbidden') return false; return sh?.presence === 'required' || pl.visibility?.mode === 'visible' || Boolean(pl.frame?.inFrame); };
  // An author-required fixture keeps the region the shot gives it (Codex x229 #2).
  const regionOf = (pl) => { const sh = shotOf(pl); return sh?.presence === 'required' ? sh.screenRegion || pl.frame?.region || null : pl.frame?.region || sh?.screenRegion || null; };
  // One shown placed fixture at most (Codex x232): its sentence says what else may glow; two would each claim "the single".
  const shownAll = (placements || []).filter(shownNow);
  if (shownAll.length > 1) throw new ShotMapError(`lightPlacements: ${shownAll.map((pl) => pl.sourceId).join(', ')} are all shown in the frame — show at most one placed light and keep the others hidden`);
  const bad = (placements || []).filter((pl) => shownNow(pl) && inView(pl.coord, cam, subj, 90, 0) === false);
  if (bad.length) throw new ShotMapError(`lightPlacements: ${bad.map((pl) => pl.sourceId).join(', ')} is marked in the frame but stands beside or behind the camera — place it in front of the camera or keep it outside the frame`);
  // Never behind the person it lights (Denis 10.12): from behind it lights only an edge, the face stays dark.
  const behind = (placements || []).filter((pl) => { const r = frameDirection(pl.coord, cam, { subject: subj }).rel; return r != null && Math.abs(r) < 67.5; });
  if (behind.length) throw new ShotMapError(`lightPlacements: ${behind.map((pl) => pl.sourceId).join(', ')} stands behind the subject it lights — place it between the camera and the subject, above or to the side of her face`);
  // A shown lamp is written "closer to the camera than her" (Gate 1f E_v1/E_v2, Codex x224): its place must be that.
  // Also nearer the camera than she is, not only in front of her along the view (Codex x227 #2).
  const dist = (a, b) => { const pa = scenePos(a); const pb = b?.bearing ? scenePos(b) : [0, 0]; return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]); };
  const far = (placements || []).filter((pl) => shownNow(pl) && (depthLayerOf(pl.coord, cam, subj) !== 'foreground' || !(dist(pl.coord, cam) < dist(subj?.bearing ? subj : { bearing: 'centre' }, cam))));
  if (far.length) throw new ShotMapError(`lightPlacements: ${far.map((pl) => pl.sourceId).join(', ')} is shown in the frame but does not stand between the camera and the subject — a shown lamp hangs between the camera and the subject (on the camera's side, in front of her), or choose hidden`);
  // A side for the light on the face (Codex x206 #1): straight in front of her it lights both cheeks flat; and a visible
  // fixture stands on the side of the frame its light comes from.
  // No direction at all ("centre": at the subject's own spot) gives no side either (Codex x207 #1).
  const sideOf = (pl) => { const r = frameDirection(pl.coord, cam, { subject: subj }).rel; return r == null || Math.abs(r) > 157.5 ? null : r > 0 ? 'right' : 'left'; };
  const flat = (placements || []).filter((pl) => sideOf(pl) === null);
  if (flat.length) throw new ShotMapError(`lightPlacements: ${flat.map((pl) => pl.sourceId).join(', ')} stands straight in front of the subject — move it a little to one side so its light falls on one cheek`);
  // Two placed sources that would read the same are one light to the model (Codex x207 #5): place them apart.
  const seen = new Map();
  for (const pl of placements || []) { const vis = shownNow(pl); const key = [vis ? 'visible' : 'hidden', sideOf(pl), pl.heightVsHead, vis ? regionOf(pl) : '', vis ? pl.frameShare : '', vis ? pl.fixtureFamily || pl.family : (['contained', 'narrow'].includes(SPREAD[pl.fixtureFamily || pl.family]) ? 'pool' : 'light'), pl.fixtureColour].join('|'); if (seen.has(key)) throw new ShotMapError(`lightPlacements: ${seen.get(key)} and ${pl.sourceId} would read as the same light — give them different places or heights`); seen.set(key, pl.sourceId); }
  const wrong = (placements || []).filter((pl) => { const sd = sideOf(pl); const rg = regionOf(pl); return shownNow(pl) && sd && ((sd === 'right' && /left/.test(rg || '')) || (sd === 'left' && /right/.test(rg || ''))); });
  if (wrong.length) throw new ShotMapError(`lightPlacements: ${wrong.map((pl) => pl.sourceId).join(', ')} is seen on one side of the frame but its place lights her from the other — make the region and the place agree`);
  // A shown lamp that lights one side of the face stands on that side of the frame (Codex x230 P5): the upper centre is
  // only for a light straight in line with her, which gives no side and is refused above.
  const centred = (placements || []).filter((pl) => shownNow(pl) && sideOf(pl) && regionOf(pl) === 'upper-centre');
  if (centred.length) throw new ShotMapError(`lightPlacements: ${centred.map((pl) => pl.sourceId).join(', ')} lights her from one side but is shown in the upper centre — show it in the upper left or upper right, on the side its light comes from`);
}

// A copy of the portrait for light geometry only (paths, edges, distances): placed sources and their fixtures carry
// the director's place, marked as the director's. The portrait used for identity and the contract stays as it was.
export function geometryPortrait(portrait, placements) {
  if (!placements?.length) return portrait;
  const g = JSON.parse(JSON.stringify(portrait));
  for (const pl of placements) {
    const s = g.sources.find((x) => x.id === pl.sourceId);
    // The centre is a complete place (at the subject); the light geometry wants a distance, so it gets 'contact' (x198).
    const radius = pl.coord.bearing === 'centre' ? 'contact' : pl.coord.radius;
    if (s) { s.sceneCoord = { bearing: pl.coord.bearing, radius, elevation: pl.coord.elevation }; s.positionEvidence = 'director'; s.placementId = pl.id; if (pl.colour && !s.colour) s.colour = pl.colour; if (pl.family) { s.family = pl.family; s.familyBy = 'director'; } }
    const o = pl.objectId ? g.objects.find((x) => x.id === pl.objectId) : null;
    if (o) { o.sceneCoord = { bearing: pl.coord.bearing, radius, elevation: pl.coord.elevation }; o.positionEvidence = 'director'; }
  }
  return g;
}
