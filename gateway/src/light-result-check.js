// After a clip (Denis 10.12, Codex x204/x205): did the light land where the prompt said? Compares the written side of a
// linked light with the measured brighter half of the face (director-measure v1), and for a visible fixture whether a
// persistent compact light (v2) sits in its frame region. Reads the frozen measures; never changes them.
const REGION_BOX = {
  'upper-left': [0, 0, 0.4, 0.4], 'upper-centre': [0.3, 0, 0.7, 0.4], 'upper-right': [0.6, 0, 1, 0.4],
  left: [0, 0.2, 0.4, 0.8], right: [0.6, 0.2, 1, 0.8],
};
export function checkMeasuredLight({ side = null, mode = null, region = null } = {}, { v1 = null, v2 = null } = {}) {
  const out = {};
  if (side) {
    const measured = v1?.clip?.brighterSide ?? null;
    // A side was asked: a neutral face (no brighter half) is a failure too.
    out.side = { expected: `screen-${side}`, measured, verdict: measured === `screen-${side}` ? 'pass' : 'fail' };
  }
  if (mode === 'visible' && region) {
    const box = REGION_BOX[region];
    const tracks = (v2?.clip?.strayLights?.tracks || v2?.clip?.tracks || []).filter((t) => Array.isArray(t?.c));
    const inBox = (c) => box && c[0] >= box[0] && c[0] <= box[2] && c[1] >= box[1] && c[1] <= box[3];
    const hit = tracks.findIndex((t) => inBox(t.c));
    out.fixture = !box || !tracks.length ? { expectedRegion: region, verdict: 'manual-review' } : hit >= 0 ? { expectedRegion: region, matchedTrack: hit, centroid: tracks[hit].c, verdict: 'pass' } : { expectedRegion: region, verdict: 'fail' };
  }
  return out;
}
