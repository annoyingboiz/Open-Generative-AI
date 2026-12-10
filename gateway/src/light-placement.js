// The director's placement of a light source nobody placed (Denis 10.12, design Codex x187).
//
// When neither the author's text nor a place picture says where a source is, the portrait keeps only its height
// (positionEvidence "height-only", fix 1). The director then chooses, as a director, where it stands and whether it is
// seen in the frame — one decision, recorded with owner B and never as the author's fact. That one decision drives the
// light's direction on the face, the light book's paths, the fixture's visibility in the frame and the night template.
// The portrait itself stays unchanged (its fingerprint too); the shot's analysis and a geometry copy of the portrait
// carry the chosen place.
import { ShotMapError, BEARINGS, RADII } from './shot-map.js';

export const FRAME_REGIONS = ['upper-left', 'upper-centre', 'upper-right', 'left', 'right', 'edge'];
export const FRAME_SHARES = ['tiny', 'small', 'medium'];
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// The sources that need the director's place: on, placed by nothing but their height, not a sun or sky direction.
export function needsPlacement(portrait) {
  return (portrait?.sources || []).filter((s) => s.positionEvidence === 'height-only' && s.coordMode !== 'incoming-direction' && s.state !== 'off' && !s.excludedByAuthor);
}

// Normalises the director's raw lightPlacements against the portrait. Throws ShotMapError (the director is asked once
// more) when a needed source has no valid record.
export function normalizePlacements(raw, portrait) {
  const need = needsPlacement(portrait);
  if (!need.length) return [];
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const problems = [];
  need.forEach((src, k) => {
    const r = list.find((x) => String(x?.sourceId || '') === src.id);
    if (!r) { problems.push(`${src.id} (${src.kind}) has no record`); return; }
    const bearing = BEARINGS.includes(r?.coord?.bearing) ? r.coord.bearing : null;
    const radius = RADII.includes(r?.coord?.radius) && r.coord.radius !== 'infinite' ? r.coord.radius : null;
    if (!bearing || (bearing !== 'centre' && !radius)) { problems.push(`${src.id} needs coord.bearing and coord.radius`); return; }
    const inFrame = r?.frame?.inFrame === true;
    const region = inFrame ? (FRAME_REGIONS.includes(r?.frame?.region) ? r.frame.region : null) : null;
    const share = inFrame ? (FRAME_SHARES.includes(r?.frame?.share) ? r.frame.share : null) : null;
    if (inFrame && (!region || !share)) { problems.push(`${src.id} is in the frame but has no frame.region or frame.share`); return; }
    out.push({ id: `PL${k + 1}`, sourceId: src.id, objectId: src.objectId || null, kind: src.kind, coord: { bearing, radius: bearing === 'centre' ? null : radius, elevation: src.sceneCoord?.elevation || null }, frame: { inFrame, region, share }, reason: str(r?.reason, 200) || null, owner: 'B', provenance: 'director-decision' });
  });
  if (problems.length) throw new ShotMapError(`lightPlacements: ${problems.slice(0, 4).join('; ')} — give one record for every height-only source that is on`);
  return out;
}

// Puts the placements into the shot's analysis: the emitter and its fixture take the chosen place, the fixture's shot
// record follows the frame decision, and an unplaced subject stands at the centre of the director's staging (the basis
// the camera and the placements share). Never touches a source the author or a picture placed.
export function applyPlacements(an, placements) {
  if (!placements?.length) return an;
  for (const pl of placements) {
    const em = an.scene.emitters.find((m) => m.id === pl.sourceId);
    if (!em) continue;
    const c = { bearing: pl.coord.bearing, radius: pl.coord.radius, elevation: em.sceneCoord?.elevation || pl.coord.elevation || 'high' };
    em.sceneCoord = c; em.placementId = pl.id; em.frame = pl.frame;
    if (pl.objectId) {
      const ent = an.scene.entities.find((e) => e.id === pl.objectId);
      if (ent) { ent.sceneCoord = { ...c }; ent.placementId = pl.id; }
      const sh = (an.shot.entities || []).find((x) => x.entityId === pl.objectId);
      if (sh && sh.presence !== 'forbidden') {
        sh.frameState = pl.frame.inFrame ? 'visible' : 'offFrame';
        sh.screenRegion = pl.frame.inFrame ? pl.frame.region : null;
      }
    }
  }
  const subj = an.scene.entities.find((e) => e.id === an.shot?.camera?.lookAtEntityId);
  if (subj && !subj.sceneCoord?.bearing) { subj.sceneCoord = { bearing: 'centre', radius: null, elevation: subj.sceneCoord?.elevation || 'level' }; subj.stagedBy = 'director'; }
  return an;
}

// A copy of the portrait for light geometry only (paths, edges, distances): placed sources and their fixtures carry
// the director's place, marked as the director's. The portrait used for identity and the contract stays as it was.
export function geometryPortrait(portrait, placements) {
  if (!placements?.length) return portrait;
  const g = JSON.parse(JSON.stringify(portrait));
  for (const pl of placements) {
    const s = g.sources.find((x) => x.id === pl.sourceId);
    if (s) { s.sceneCoord = { bearing: pl.coord.bearing, radius: pl.coord.radius, elevation: s.sceneCoord?.elevation || pl.coord.elevation }; s.positionEvidence = 'director'; s.placementId = pl.id; }
    const o = pl.objectId ? g.objects.find((x) => x.id === pl.objectId) : null;
    if (o) { o.sceneCoord = { bearing: pl.coord.bearing, radius: pl.coord.radius, elevation: o.sceneCoord?.elevation || s?.sceneCoord?.elevation || null }; o.positionEvidence = 'director'; }
  }
  return g;
}
