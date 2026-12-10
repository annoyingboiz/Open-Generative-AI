#!/usr/bin/env python3
"""director-measure/2 — two numbers added beside profile v1 (Denis 10.12; design Codex x176, Claude).

v1 (measure.py, frozen at 8a5f50f) is not changed and keeps its own sidecar. This script writes a second sidecar
<label>.v2.json with only the new numbers, on the same sample times and the same decoding:

  placeLikeness       does the clip keep the place of the place picture (layout, things, materials), re-rendered out of
                      focus, darker and from a nearby viewpoint? DINOv2-large dense patch features on both pictures with
                      people masked, exposure normalised by a global gain, the sharper picture blurred to match, mutual
                      nearest patches -> a homography (RANSAC, spread over the frame) -> local match cosine in 4x4 cells,
                      the 25th percentile of the cells both ways; 0 when no consistent geometry is found. Raw score per
                      frame, then mapped to 0..1 by the frozen calibration (P05 of the positive controls, N95 of the
                      negative controls); 0.5 is the threshold. Not ready (no mapped number) when P05 <= N95.
  strayLightAreaPpm   area (parts per million of the valid background) of compact emitting highlights in the background
                      beyond the allowed visible lamps: scene-linear luminance at least 3 EV above its local surround,
                      grown to 1.5 EV, merged, shape-filtered, tracked over the sampled frames (persistent only); the
                      --allowed-lights N most persistent and largest tracks are exempt.

Models: v1's Grounding DINO base + SAM 2.1 for people (the stand cache, read-only), DINOv2-large (Apache-2.0,
downloaded to /mnt/ml-data/director-measure/models/hf). Runs offline.
"""
import argparse, glob, json, math, os, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import measure as m1  # noqa: E402  (v1, unchanged: decoding, luminance, people)
import numpy as np  # noqa: E402

PROFILE = "director-measure/2"
INHERITS = "director-measure/1@8a5f50f"
DINO_DIR = sorted(glob.glob("/mnt/ml-data/director-measure/models/hf/hub/models--facebook--dinov2-large/snapshots/*"))
CALIB = Path(os.environ.get("MEASURE_V2_CALIB", "/mnt/ml-data/director-measure/v2/calibration-v2.json"))
EPS = 1e-6
# place likeness
MAX_SIDE, PATCH = 518, 14
MASKED_PATCH = 0.20           # a patch with more than this share of person pixels is not used
SIGMAS = (0, 1, 2, 3, 4, 6, 8, 12)
RANSAC_T, LOCAL_R = 0.04, 0.08   # shares of the picture diagonal
MIN_INLIERS, MIN_CELLS, MIN_SPREAD = 12, 6, 4   # inliers spread over >= 4 of 16 cells (a person and a near table often cover the lower half)
# stray lights
CORE_EV, HALO_EV, MIN_Y = 3.0, 1.5, 0.08
SURROUND_R, BG_DILATE = 0.03, 0.02
MAX_DIAM, MAX_ASPECT, MIN_SOLID = 0.12, 6.0, 0.25
TRACK_R = 0.03


class Models2:
    def __init__(self, device):
        import cv2, torch
        from transformers import AutoModel, AutoModelForZeroShotObjectDetection, AutoProcessor, Sam2Model, Sam2Processor
        self.cv2, self.torch, self.device = cv2, torch, device
        if not DINO_DIR:
            raise SystemExit("DINOv2-large not found under /mnt/ml-data/director-measure/models/hf")
        self.dino_dir = DINO_DIR[-1]
        self.dino = AutoModel.from_pretrained(self.dino_dir).to(device).eval()
        self.gd = AutoModelForZeroShotObjectDetection.from_pretrained(m1.GDINO).to(device).eval()
        self.gdp = AutoProcessor.from_pretrained(m1.GDINO)
        self.sam = Sam2Model.from_pretrained(m1.SAM).to(device).eval()
        self.samp = Sam2Processor.from_pretrained(m1.SAM)

    people = m1.Models.people
    mask = m1.Models.mask

    def person_mask(self, img):
        from PIL import Image
        pil = Image.fromarray(img)
        H, W = img.shape[:2]
        m = np.zeros((H, W), bool)
        for _, bx in self.people(pil):
            # A "person" box over most of the frame is a detector error on a dark or empty picture, never a person to
            # mask (calibration: whole controls were masked away).
            if (bx[2] - bx[0]) * (bx[3] - bx[1]) > 0.7 * W * H:
                continue
            m |= self.mask(pil, bx)
        # grown like v1 (1.5 % of the diagonal as a radius) so the subject's edge never feeds place features (Codex x179)
        r = max(1, int(round(m1.DILATE * math.hypot(W, H))))
        return self.cv2.dilate(m.astype(np.uint8), self.cv2.getStructuringElement(self.cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))).astype(bool)

    def features(self, img, ignore):
        """Patch features (last four blocks, each L2-normalised, averaged, normalised) and each patch's ignored share."""
        torch, cv2 = self.torch, self.cv2
        H, W = img.shape[:2]
        s = MAX_SIDE / max(H, W)
        w, h = max(PATCH, int(round(W * s / PATCH)) * PATCH), max(PATCH, int(round(H * s / PATCH)) * PATCH)
        x = cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        ig = cv2.resize(ignore.astype(np.float32), (w, h), interpolation=cv2.INTER_AREA)
        mean, std = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)
        t = torch.tensor(((x - mean) / std).transpose(2, 0, 1)[None], device=self.device)
        with torch.inference_mode():
            out = self.dino(pixel_values=t, output_hidden_states=True)
        gh, gw = h // PATCH, w // PATCH
        hs = [torch.nn.functional.normalize(o[0, 1:1 + gh * gw].float(), dim=-1) for o in out.hidden_states[-4:]]
        f = torch.nn.functional.normalize(sum(hs) / 4, dim=-1).cpu().numpy()
        share = ig.reshape(gh, PATCH, gw, PATCH).mean((1, 3)).reshape(-1)
        ys, xs = np.mgrid[0:gh, 0:gw]
        pos = np.stack([(xs.reshape(-1) + 0.5) / gw, (ys.reshape(-1) + 0.5) / gh], 1)      # 0..1
        return f, share <= MASKED_PATCH, pos, (gw, gh)


# ── place likeness ───────────────────────────────────────────────────────────────────────────────────────────────
def lin(img):
    return m1.scene_linear(img.astype(np.float32) / 255.0)


def enc(v):
    return (np.clip(np.where(v < 0.018, 4.5 * v, 1.099 * np.power(np.maximum(v, 0), 0.45) - 0.099), 0, 1) * 255 + 0.5).astype(np.uint8)


def exposure_normalise(img, ignore):
    v = lin(img)
    y = m1.lum(v)
    med = float(np.median(y[~ignore])) if (~ignore).sum() > 100 else float(np.median(y))
    g = float(np.clip(math.log2(0.18 / max(med, 1e-5)), -4, 2))
    return enc(v * 2 ** g), g


def spectrum(gray, ignore, cv2):
    g = gray.astype(np.float32).copy()
    g[ignore] = float(np.mean(g[~ignore])) if (~ignore).any() else 0
    S = 256
    g = cv2.resize(g, (S, S), interpolation=cv2.INTER_AREA)
    P = np.abs(np.fft.fftshift(np.fft.fft2(g - g.mean()))) ** 2
    yy, xx = np.mgrid[0:S, 0:S] - S // 2
    r = np.hypot(xx, yy)
    bands = [(S / 32, S / 4)]   # spatial periods of 4..32 px on the 256 grid
    lo, hi = bands[0]
    rs = np.arange(int(lo), int(hi) + 1)
    return np.array([np.log(P[(r >= k) & (r < k + 1)].mean() + 1e-6) for k in rs])


def blur_match(a, ia, b, ib, cv2):
    """Blur the sharper picture so the two radial power spectra agree best; returns both pictures and the sigma used."""
    ga, gb = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY), cv2.cvtColor(b, cv2.COLOR_RGB2GRAY)
    sa, sb = spectrum(ga, ia, cv2), spectrum(gb, ib, cv2)
    sharper_a = sa.mean() > sb.mean()
    src, ig, target = (a, ia, sb) if sharper_a else (b, ib, sa)
    scale = min(src.shape[:2]) / 480.0           # sigmas are in pixels of a 480-line picture
    best = (1e18, 0)
    for s in SIGMAS:
        x = cv2.GaussianBlur(src, (0, 0), s * scale) if s else src
        d = float(np.mean((spectrum(cv2.cvtColor(x, cv2.COLOR_RGB2GRAY), ig, cv2) - target) ** 2))
        best = min(best, (d, s))
    s = best[1]
    out = cv2.GaussianBlur(src, (0, 0), s * scale) if s else src
    return (out, b, s, "reference") if sharper_a else (a, out, s, "frame")


def cells(pos, valid, vals, n=4):
    out = []
    ci = np.minimum((pos[:, 0] * n).astype(int), n - 1) + n * np.minimum((pos[:, 1] * n).astype(int), n - 1)
    for c in range(n * n):
        sel = valid & (ci == c) & np.isfinite(vals)
        if sel.sum() >= 3:
            out.append(float(np.median(vals[sel])))
    return out


def place_raw(M2, ref, ref_ig, frame, fr_ig):
    cv2 = M2.cv2
    rn, gr = exposure_normalise(ref, ref_ig)
    fn, gf = exposure_normalise(frame, fr_ig)
    rb, fb, sigma, blurred = blur_match(rn, ref_ig, fn, fr_ig, cv2)
    Fr, vr, pr, _ = M2.features(rb, ref_ig)
    Ff, vf, pf, _ = M2.features(fb, fr_ig)
    diag = {"gainRefEv": round(gr, 3), "gainFrameEv": round(gf, 3), "blurSigma": sigma, "blurred": blurred,
            "validPatchesRef": int(vr.sum()), "validPatchesFrame": int(vf.sum())}
    if vr.sum() < 20 or vf.sum() < 20:
        return 0.0, {**diag, "reason": "too few unmasked patches"}
    # aspect-correct coordinates so distances are in shares of the picture diagonal
    def xy(p, shape):
        h, w = shape[:2]; d = math.hypot(w, h)
        return np.stack([p[:, 0] * w / d, p[:, 1] * h / d], 1)
    qr, qf = xy(pr, ref.shape), xy(pf, frame.shape)
    ir, iff = np.where(vr)[0], np.where(vf)[0]
    S = Ff[iff] @ Fr[ir].T
    nf = S.argmax(1); nr = S.argmax(0)
    mutual = [(k, nf[k]) for k in range(len(iff)) if nr[nf[k]] == k]
    if len(mutual) < MIN_INLIERS:
        return 0.0, {**diag, "reason": "too few mutual matches", "mutual": len(mutual)}
    sims = np.array([S[k, j] for k, j in mutual])
    top = np.argsort(-sims)[: max(MIN_INLIERS, int(len(mutual) * 0.2))]
    src = np.float32([qf[iff[mutual[t][0]]] for t in top]); dst = np.float32([qr[ir[mutual[t][1]]] for t in top])
    Hm, inl = cv2.findHomography(src, dst, cv2.RANSAC, RANSAC_T)
    if Hm is None or inl is None:
        return 0.0, {**diag, "reason": "no homography", "mutual": len(mutual)}
    inl = inl.reshape(-1).astype(bool)
    fpos = np.array([pf[iff[mutual[t][0]]] for t in top])[inl]
    spread = len(set((np.minimum((fpos[:, 0] * 4).astype(int), 3) + 4 * np.minimum((fpos[:, 1] * 4).astype(int), 3)).tolist()))
    diag.update({"mutual": len(mutual), "inliers": int(inl.sum()), "inlierCells": spread})
    if inl.sum() < MIN_INLIERS or spread < MIN_SPREAD:
        return 0.0, {**diag, "reason": "geometry not consistent over the frame"}
    def local(Fa, qa, va, Fb, qb, vb, Hab):
        proj = cv2.perspectiveTransform(qa[None].astype(np.float32), Hab)[0]
        out = np.full(len(qa), np.nan, np.float32)
        ib = np.where(vb)[0]
        for k in np.where(va)[0]:
            d = np.hypot(*(qb[ib] - proj[k]).T)
            near = ib[d <= LOCAL_R]
            if len(near):
                out[k] = float((Fb[near] @ Fa[k]).max())
        return out
    lf = local(Ff, qf, vf, Fr, qr, vr, Hm)
    lr = local(Fr, qr, vr, Ff, qf, vf, np.linalg.inv(Hm))
    cf, cr = cells(pf, vf, lf), cells(pr, vr, lr)
    diag.update({"cellsFrame": len(cf), "cellsRef": len(cr)})
    if len(cf) < MIN_CELLS or len(cr) < MIN_CELLS:
        return 0.0, {**diag, "reason": "too few matched cells"}
    F, R = float(np.percentile(cf, 25)), float(np.percentile(cr, 25))
    diag.update({"F": round(F, 4), "R": round(R, 4)})
    return math.sqrt(max(0.0, F) * max(0.0, R)), diag


def mapped(raw, cal):
    if not cal or cal.get("P05") is None or cal.get("N95") is None or cal["P05"] <= cal["N95"]:
        return None
    return round(float(np.clip((raw - cal["N95"]) / (cal["P05"] - cal["N95"]), 0, 1)), 4)


# ── stray lights ─────────────────────────────────────────────────────────────────────────────────────────────────
def emitters(img, person, cv2):
    """Compact emitting highlights in the background of one frame: list of {centroid, area, core, peakEv}."""
    H, W = img.shape[:2]
    D = math.hypot(W, H)
    Y = m1.lum(lin(img))
    r = max(1, int(round(BG_DILATE * D)))
    bg = ~cv2.dilate(person.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))).astype(bool)
    L = np.log2(Y + 1e-4).astype(np.float32)
    # local surround: masked normalised Gaussian mean of log luminance (radius 3 % of the diagonal)
    s = SURROUND_R * D / 2
    num = cv2.GaussianBlur(np.where(bg, L, 0).astype(np.float32), (0, 0), s)
    den = cv2.GaussianBlur(bg.astype(np.float32), (0, 0), s)
    B = num / np.maximum(den, 1e-3)
    ex = L - B
    core = bg & (ex >= CORE_EV) & (Y >= MIN_Y)
    halo = bg & (ex >= HALO_EV)
    n, lab, stats, cent = cv2.connectedComponentsWithStats(halo.astype(np.uint8), 8)
    out = []
    for i in range(1, n):
        comp = lab == i
        k = int((comp & core).sum())
        if k < 2:
            continue
        area = int(stats[i, cv2.CC_STAT_AREA])
        d = math.sqrt(4 * area / math.pi)
        w, h = stats[i, cv2.CC_STAT_WIDTH], stats[i, cv2.CC_STAT_HEIGHT]
        aspect = max(w, h) / max(1, min(w, h))
        cnts, _ = cv2.findContours(comp.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        hull = cv2.convexHull(max(cnts, key=cv2.contourArea))
        solid = area / max(1.0, cv2.contourArea(hull))
        if not (2 <= d <= MAX_DIAM * D and aspect < MAX_ASPECT and solid > MIN_SOLID):
            continue
        out.append({"c": [float(cent[i][0] / W), float(cent[i][1] / H)], "area": area, "core": k, "peakEv": round(float(ex[comp].max()), 2)})
    return out, int(bg.sum())


def shifts(imgs, persons, cv2):
    """Background shift between consecutive samples (phase correlation on non-person pixels), in shares of the frame —
    a lamp that moves with the camera stays one track (Codex x179)."""
    out = [(0.0, 0.0)]
    prev = None
    for img, p in zip(imgs, persons):
        g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
        g[p] = float(g[~p].mean()) if (~p).any() else 0.0
        if prev is not None:
            (dx, dy), _ = cv2.phaseCorrelate(prev, g)
            out.append((dx / g.shape[1], dy / g.shape[0]))
        prev = g
    return out


def track(per_frame, n_frames, moves=None):
    tracks = []
    for fi, ems in enumerate(per_frame):
        mv = moves[fi] if moves else (0.0, 0.0)
        for t in tracks:        # every track follows the background, also across a missed sample (Codex x180)
            t["c"] = [t["c"][0] + mv[0], t["c"][1] + mv[1]]
        for e in ems:
            best = None
            for t in tracks:
                if t["last"] == fi:
                    continue
                d = math.hypot(t["c"][0] - e["c"][0], t["c"][1] - e["c"][1])
                if d <= TRACK_R and (best is None or d < best[0]):
                    best = (d, t)
            if best:
                t = best[1]; t["frames"].append(fi); t["areas"].append(e["area"]); t["c"] = e["c"]; t["last"] = fi
            else:
                tracks.append({"c": e["c"], "frames": [fi], "areas": [e["area"]], "last": fi})
    for t in tracks:
        f = sorted(t["frames"])
        t["persistent"] = len(f) >= max(2, math.ceil(0.3 * n_frames)) or any(b - a == 1 for a, b in zip(f, f[1:]))
        t["meanArea"] = float(np.mean(t["areas"]))
    return tracks


# ── main ─────────────────────────────────────────────────────────────────────────────────────────────────────────
def frames_of(video, step):
    info = m1.probe(video)
    frames, assumed = m1.decode(video, info)
    fps = info["fps"]
    idx = sorted(set([int(round(k * step * fps)) for k in range(int(len(frames) / fps / step) + 1)] + [len(frames) - 1]))
    return [(i / fps, frames[i]) for i in idx if 0 <= i < len(frames)], info, assumed


def summary(v):
    v = [x for x in v if x is not None]
    if not v:
        return None
    return {"median": round(float(np.median(v)), 4), "p05": round(float(np.percentile(v, 5)), 4), "p95": round(float(np.percentile(v, 95)), 4), "n": len(v)}


def controls(ref, rng, cv2, mild=False):
    """Transformed copies of a picture: viewpoint (perspective, zoom, shift, quadrant parallax), exposure, blur, white
    balance, compression — the changes a faithful clip may show (Codex x176)."""
    H, W = ref.shape[:2]
    out = []
    for k in range(12):
        x = ref.astype(np.float32)
        q = 0.04
        src = np.float32([[0, 0], [W, 0], [W, H], [0, H]])
        dst = (src + rng.uniform(-q, q, (4, 2)) * [W, H]).astype(np.float32)
        x = cv2.warpPerspective(x, cv2.getPerspectiveTransform(src, dst), (W, H), borderMode=cv2.BORDER_REFLECT)
        z = float(rng.uniform(0.90, 1.12)); tx, ty = (rng.uniform(-0.08, 0.08, 2) * [W, H]).tolist()
        A = cv2.getRotationMatrix2D((W / 2, H / 2), 0, z); A[:, 2] += [tx, ty]
        x = cv2.warpAffine(x, A, (W, H), borderMode=cv2.BORDER_REFLECT)
        if k % 3 == 0:   # mild quadrant parallax
            for (y0, y1, x0, x1) in ((0, H // 2, 0, W // 2), (0, H // 2, W // 2, W), (H // 2, H, 0, W // 2), (H // 2, H, W // 2, W)):
                d = rng.uniform(-0.02, 0.02, 2) * [W, H]
                M = np.float32([[1, 0, d[0]], [0, 1, d[1]]])
                x[y0:y1, x0:x1] = cv2.warpAffine(x, M, (W, H), borderMode=cv2.BORDER_REFLECT)[y0:y1, x0:x1]
        v = m1.scene_linear(np.clip(x, 0, 255) / 255.0) * 2 ** rng.uniform(-2 if mild else -4, 1)
        v = v * np.array([1 + rng.uniform(-0.15, 0.15), 1, 1 + rng.uniform(-0.15, 0.15)], np.float32)
        x = enc(v)
        s = rng.choice([0, 2, 4, 6] if mild else [0, 2, 4, 6, 8, 12]) * min(H, W) / 480.0
        if s:
            x = cv2.GaussianBlur(x, (0, 0), s)
        okj, buf = cv2.imencode(".jpg", cv2.cvtColor(x, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(30, 80))])
        out.append(cv2.cvtColor(cv2.imdecode(buf, 1), cv2.COLOR_BGR2RGB))
    return out


def swap_quadrants(img):
    H, W = img.shape[:2]; h, w = H // 2, W // 2
    x = img.copy(); a = img[:h, :w].copy(); b = img[h:2 * h, w:2 * w].copy()
    x[:h, :w] = b; x[h:2 * h, w:2 * w] = a
    return x


def calibrate(M2, ref_path, positives, negatives, out_path):
    """P05 of the positive controls (the place picture transformed, and real re-renders of the same place) and N95 of the
    negative controls (other places, and the place with two quadrants swapped), each through the same transforms. Real
    clips are never used to set it; they are the acceptance test."""
    from PIL import Image
    cv2 = M2.cv2
    rng = np.random.default_rng(20261210)
    load = lambda p: np.asarray(Image.open(p).convert("RGB"))
    ref = load(ref_path); rig = M2.person_mask(ref)
    pos_imgs = [("synthetic", x) for x in controls(ref, rng, cv2)] + [(p, x) for p in positives for x in [load(p)] + controls(load(p), rng, cv2, mild=True)[:3]]
    neg_imgs = [("swapped", x) for x in [swap_quadrants(ref)] + controls(swap_quadrants(ref), rng, cv2)[:5]] + [(p, x) for p in negatives for x in [load(p)] + controls(load(p), rng, cv2, mild=True)[:3]]
    def score(items):
        rows = []
        for name, x in items:
            ig = M2.person_mask(x)
            r, d = place_raw(M2, ref, rig, x, ig)
            rows.append({"from": name, "raw": round(r, 4), "reason": d.get("reason")})
        return rows
    P, N = score(pos_imgs), score(neg_imgs)
    p05, n95 = float(np.percentile([r["raw"] for r in P], 5)), float(np.percentile([r["raw"] for r in N], 95))
    import hashlib
    cal = {"profile": PROFILE, "reference": ref_path, "referenceSha256": hashlib.sha256(Path(ref_path).read_bytes()).hexdigest(), "P05": round(p05, 4), "N95": round(n95, 4), "ready": p05 > n95,
           "threshold": round((p05 + n95) / 2, 4) if p05 > n95 else None, "positives": P, "negatives": N, "seed": 20261210}
    Path(out_path).write_text(json.dumps(cal, indent=1))
    print(json.dumps({"P05": cal["P05"], "N95": cal["N95"], "ready": cal["ready"], "nPos": len(P), "nNeg": len(N)}))


def stray_controls(M2, video, out_path):
    """Synthetic controls for strayLightAreaPpm (Codex x176): small lights injected into the real background are found
    and their area grows with their size; lights inside a person are never counted; one large soft lamp marked allowed
    leaves zero; codec-like one-pixel spikes and a thin bright edge are rejected."""
    cv2 = M2.cv2
    samples, _, _ = frames_of(Path(video), 0.5)
    base = [img for _, img in samples[:5]]
    persons = [M2.person_mask(img) for img in base]
    H, W = base[0].shape[:2]
    rng = np.random.default_rng(7)
    def inject(img, pts, sigma, ev_gain):
        v = lin(img)
        yy, xx = np.mgrid[0:H, 0:W]
        for (x, y) in pts:
            g = np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sigma ** 2))[..., None]
            v = v + g * min(1.0, 0.02 * 2 ** ev_gain) * np.array([1.0, 0.85, 0.6], np.float32)
        return enc(v)
    def run(imgs, allowed):
        per = [emitters(img, p, cv2)[0] for img, p in zip(imgs, persons)]
        nbg = [emitters(img, p, cv2)[1] for img, p in zip(imgs, persons)]
        tr = track(per, len(imgs), shifts(imgs, persons, cv2))
        pers = sorted([t for t in tr if t["persistent"]], key=lambda t: (-len(t["frames"]), -t["meanArea"]))
        al = pers[:allowed]
        area = [sum(t["areas"][t["frames"].index(fi)] for t in pers if t not in al and fi in t["frames"]) * 1e6 / max(1, nbg[fi]) for fi in range(len(imgs))]
        return {"tracks": len(pers), "unexpected": len(pers) - len(al), "p95": round(float(np.percentile(area, 95)), 1)}
    bgpts = []
    while len(bgpts) < 3:
        x, y = int(rng.integers(W * 0.05, W * 0.95)), int(rng.integers(H * 0.05, H * 0.6))
        if not any(p[y, x] for p in persons):
            bgpts.append((x, y))
    inside = []
    for _ in range(500):
        x, y = int(rng.integers(0, W)), int(rng.integers(0, H))
        if all(p[y, x] for p in persons):
            inside.append((x, y)); break
    res = {"baseline": run(base, 0)}
    for sig in (1.0, 2.0, 4.0):
        res[f"inject3_sigma{sig}"] = run([inject(i, bgpts, sig, 6) for i in base], 0)
    if inside:
        res["insidePerson"] = run([inject(i, inside, 2.0, 6) for i in base], 0)
    big = [inject(i, [bgpts[0]], max(H, W) * 0.03, 6) for i in base]
    res["oneLargeAllowed"] = run(big, 1)
    spk = []
    for i in base:
        x = i.copy(); ys, xs = rng.integers(0, H, 30), rng.integers(0, W, 30); x[ys, xs] = 255; spk.append(x)
    res["onePixelSpikes"] = run(spk, 0)
    edge = []
    for i in base:
        x = i.copy(); x[int(H * 0.2), int(W * 0.1):int(W * 0.6)] = 255; edge.append(x)
    res["thinEdge"] = run(edge, 0)
    Path(out_path).write_text(json.dumps(res, indent=1))
    print(json.dumps(res))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--out", required=True, help="v2 sidecar path (<label>.v2.json)")
    ap.add_argument("--ref-place", default=None, help="the place picture the clip was made from")
    ap.add_argument("--allowed-lights", type=int, default=None, help="how many light sources may glow in the frame")
    ap.add_argument("--device", default=os.environ.get("MEASURE_DEVICE", "cuda:1"))
    ap.add_argument("--step", type=float, default=0.5)
    ap.add_argument("--label", default=None)
    ap.add_argument("--generation", default=None)
    ap.add_argument("--raw-only", action="store_true", help="calibration: write raw place scores, no mapping")
    ap.add_argument("--calibrate", action="store_true", help="write calibration-v2.json: video = the place picture")
    ap.add_argument("--stray-controls", action="store_true", help="synthetic controls for the stray-light number on this clip")
    ap.add_argument("--positives", nargs="*", default=[], help="calibration: real re-renders of the same place")
    ap.add_argument("--negatives", nargs="*", default=[], help="calibration: pictures of other places")
    a = ap.parse_args()
    t0 = time.time()
    cv2 = __import__("cv2")
    M2 = Models2(a.device)
    if a.calibrate:
        return calibrate(M2, a.video, a.positives, a.negatives, a.out)
    if a.stray_controls:
        return stray_controls(M2, a.video, a.out)
    if a.video.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):      # a still (calibration controls)
        from PIL import Image
        samples, info, assumed = [(0.0, np.asarray(Image.open(a.video).convert("RGB")))], {}, {}
    else:
        samples, info, assumed = frames_of(Path(a.video), a.step)
    cal = json.loads(CALIB.read_text()) if CALIB.exists() and not a.raw_only else None
    # A calibration belongs to its own place picture (Codex x183): another place gets raw scores only.
    if cal and a.ref_place:
        import hashlib
        if cal.get("referenceSha256") != hashlib.sha256(Path(a.ref_place).read_bytes()).hexdigest():
            cal = None
    ref = ref_ig = None
    if a.ref_place:
        from PIL import Image
        ref = np.asarray(Image.open(a.ref_place).convert("RGB"))
        ref_ig = M2.person_mask(ref)
    frames, per_em, persons = [], [], []
    for t, img in samples:
        person = M2.person_mask(img)
        persons.append(person)
        row = {"t": round(t, 3), "personShare": round(float(person.mean()), 4)}
        if ref is not None:
            raw, d = place_raw(M2, ref, ref_ig, img, person)
            row["place"] = {"raw": round(raw, 4), "likeness": mapped(raw, cal), **d}
        ems, nbg = emitters(img, person, cv2)
        row["emitters"] = ems; row["validBackground"] = nbg
        per_em.append(ems); frames.append(row)
    tracks = track(per_em, len(frames), shifts([img for _, img in samples], persons, cv2))
    pers = [t for t in tracks if t["persistent"]]
    order = sorted(pers, key=lambda t: (-len(t["frames"]), -t["meanArea"]))
    allowed = order[: a.allowed_lights] if a.allowed_lights is not None else []
    ambiguous = bool(a.allowed_lights is not None and len(order) > a.allowed_lights > 0 and len(order[a.allowed_lights - 1]["frames"]) == len(order[a.allowed_lights]["frames"]) and abs(order[a.allowed_lights - 1]["meanArea"] - order[a.allowed_lights]["meanArea"]) < 0.25 * order[a.allowed_lights - 1]["meanArea"])
    for fi, row in enumerate(frames):
        extra = 0
        for t in pers:
            if t in allowed or fi not in t["frames"]:
                continue
            extra += t["areas"][t["frames"].index(fi)]
        row["strayLightAreaPpm"] = round(1e6 * extra / max(1, row["validBackground"]), 1) if a.allowed_lights is not None else None
    clip = {
        "placeLikeness": summary([r["place"]["likeness"] for r in frames if r.get("place")]) if cal else None,
        "placeRaw": summary([r["place"]["raw"] for r in frames if r.get("place")]),
        "strayLightAreaPpm": summary([r["strayLightAreaPpm"] for r in frames]),
        "strayLights": {"persistentTracks": len(pers), "allowed": len(allowed), "unexpected": len(pers) - len(allowed), "allowedSelectionAmbiguous": ambiguous,
                        "tracks": [{"c": [round(x, 3) for x in t["c"]], "frames": len(t["frames"]), "meanArea": round(t["meanArea"], 1), "allowed": t in allowed} for t in order]},
        "gates": {"placeLikeness": "median >= 0.5 (only with a calibration of this place picture)"},
        "diagnostics": {"strayLightAreaPpm": "diagnostic: with a count only, the allowed lamps are the most persistent and largest tracks, not the named fixture (Codex x183); not a gate until allowed lamps are given by position"},
        "calibration": cal,
    }
    code = Path(__file__).resolve()
    git = subprocess.run(["git", "-C", str(code.parent), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip() or None
    out = {"profile": PROFILE, "inherits": INHERITS, "label": a.label, "video": {"path": str(a.video), "probe": info, "colour": assumed},
           "reference": {"place": a.ref_place}, "links": {"generation": a.generation}, "allowedLights": a.allowed_lights,
           "provenance": {"code": str(code), "git": git, "device": a.device, "dinov2": M2.dino_dir, "seconds": round(time.time() - t0, 1),
                          "recipe": {"maxSide": MAX_SIDE, "maskedPatch": MASKED_PATCH, "sigmas": SIGMAS, "ransac": RANSAC_T, "local": LOCAL_R, "minInliers": MIN_INLIERS, "minCells": MIN_CELLS, "minSpread": MIN_SPREAD,
                                     "coreEv": CORE_EV, "haloEv": HALO_EV, "minY": MIN_Y, "surround": SURROUND_R, "bgDilate": BG_DILATE, "maxDiam": MAX_DIAM, "maxAspect": MAX_ASPECT, "minSolidity": MIN_SOLID, "trackR": TRACK_R}},
           "clip": clip, "frames": frames}
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(out, indent=1, default=m1._plain))
    print(json.dumps({"label": a.label, "placeRaw": clip["placeRaw"], "placeLikeness": clip["placeLikeness"], "stray": clip["strayLightAreaPpm"], "tracks": clip["strayLights"]["persistentTracks"], "unexpected": clip["strayLights"]["unexpected"], "seconds": out["provenance"]["seconds"]}))


if __name__ == "__main__":
    main()
