#!/usr/bin/env python3
"""director-measure/1 — local measurement of one generated clip (Denis 9.12; Codex x154 MVP, Claude x153).

One clip in, one JSON sidecar out (+ a contact sheet with the masks, so every number can be checked by eye).
Numbers, not verdicts: gates are decided elsewhere, on clips (never frames), with one frozen profile.

What it measures (profile v1):
  light    face and background in linear light (scene-linear: inverse BT.709 OETF; display-linear: BT.1886 gamma 2.4),
           face-over-background in EV, background p90, the frame's black floor and clipping, the face's two halves
           (which screen side is brighter and by how many EV), whole-clip brightness steadiness;
  depth    background = pixels that are not a person and lie well behind the subject (MoGe-2 depth), so a foreground
           table or another person's shoulder never counts as background;
  focus    background detail against face detail (Laplacian of log luminance), plus the plain Laplacian variance;
  framing  face height, estimated head top and chin, subject centre, person box;
  identity AuraFace cosine to a reference face picture (when given);
  camera   zoom and shift of the background between sampled frames (ORB + homography), cuts.

Models (all already on the stand, licences in tools/qc/LICENCES.md): YuNet (MIT) faces, MediaPipe Face Landmarker
(Apache-2.0) face mesh, Grounding DINO base (Apache-2.0) people, SAM 2.1 large (Apache-2.0) person masks, MoGe-2 ViT-L
(MIT) depth, AuraFace glintr100 (Apache-2.0) identity. Runs offline from the stand's model cache.
"""
import argparse, glob, hashlib, json, math, os, re, subprocess, sys, time
from pathlib import Path

os.environ.setdefault("HF_HOME", "/mnt/ml-data/stand/models/scale_check/hf")
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
import numpy as np

PROFILE = "director-measure/1"
HUB = os.path.join(os.environ["HF_HOME"], "hub")
FACE_TASK = "/mnt/ml-data/stand/models/qc/mediapipe/face_landmarker.task"
SAM = "facebook/sam2.1-hiera-large"
GDINO = "IDEA-Research/grounding-dino-base"
ARC_DST = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float32)
FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
             172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
EYE_A = [33, 7, 163, 144, 145, 153, 154, 155, 133, 246, 161, 160, 159, 158, 157, 173, 70, 63, 105, 66, 107]      # eye + brow
EYE_B = [263, 249, 390, 373, 374, 380, 381, 382, 362, 466, 388, 387, 386, 385, 384, 398, 300, 293, 334, 296, 336]
LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
EPS = 1e-6
CLIP = 253            # a full-range 8-bit channel at or above this is clipped (limited-range 235 expands to 255)
DILATE = 0.015        # people are grown by this share of the frame diagonal (radius) before the background is taken
BEHIND = 1.25         # background = deeper than this many times the subject's face depth


def find(pattern):
    got = sorted(glob.glob(os.path.join(HUB, pattern)))
    if not got:
        raise SystemExit(f"model file not found in the stand cache: {pattern}")
    return got[-1]


def sha256_file(p, cache):
    st = os.stat(p)
    key = f"{p}|{st.st_size}|{int(st.st_mtime)}"
    if key in cache:
        return cache[key]
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    cache[key] = h.hexdigest()
    return cache[key]


# ── decode ───────────────────────────────────────────────────────────────────────────────────────────────────────
def probe(src):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=codec_name,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,r_frame_rate,avg_frame_rate,nb_frames,duration",
                          "-of", "json", str(src)], capture_output=True, text=True, check=True).stdout
    s = json.loads(out)["streams"][0]
    n, d = s["r_frame_rate"].split("/")
    s["fps"] = float(n) / float(d)
    return s


VF = "scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int+bicubic,format=rgb24"


def decode(src, info):
    """All frames as full-range 8-bit RGB. Profile v1 accepts only 8-bit 4:2:0 constant-frame-rate video that is BT.709
    limited range or untagged (read as BT.709 limited range); anything else is refused, never silently converted."""
    W, H = int(info["width"]), int(info["height"])
    field = lambda k, ok: (info.get(k) in (None, "unknown"), info.get(k) in ok)
    checks = {"matrix": field("color_space", ("bt709",)), "range": field("color_range", ("tv", "mpeg")),
              "transfer": field("color_transfer", ("bt709",)), "primaries": field("color_primaries", ("bt709",))}
    bad = [k for k, (untagged, ok) in checks.items() if not untagged and not ok]
    if bad or info.get("pix_fmt") != "yuv420p" or info.get("avg_frame_rate") != info.get("r_frame_rate"):
        raise SystemExit(f"outside profile v1 (8-bit BT.709 limited / untagged, constant frame rate): {bad or info.get('pix_fmt') or 'variable frame rate'}")
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(src), "-vf", VF, "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    n = len(raw) // (W * H * 3)
    frames = np.frombuffer(raw, np.uint8)[: n * W * H * 3].reshape(n, H, W, 3)
    assumed = {k: ("assumed bt709" if k != "range" else "assumed limited") if untagged else "tagged" for k, (untagged, _) in checks.items()}
    gain = os.environ.get("MEASURE_TEST_GAIN_EV")       # controlled test only: a linear-light gain applied after decoding
    if gain:
        v = scene_linear(frames.astype(np.float32) / 255.0) * (2 ** float(gain))
        enc = np.where(v < 0.018, 4.5 * v, 1.099 * np.power(np.maximum(v, 0), 0.45) - 0.099)
        frames = (np.clip(enc, 0, 1) * 255 + 0.5).astype(np.uint8)
        assumed["testGainEv"] = float(gain)
    return frames, assumed


def scene_linear(v):
    """Inverse BT.709 OETF on 0..1 code values."""
    return np.where(v < 0.081, v / 4.5, np.power((v + 0.099) / 1.099, 1 / 0.45))


def lum(rgb_lin):
    return 0.2126 * rgb_lin[..., 0] + 0.7152 * rgb_lin[..., 1] + 0.0722 * rgb_lin[..., 2]


def luminances(img):
    v = img.astype(np.float32) / 255.0
    return lum(scene_linear(v)), lum(np.power(v, 2.4))


def ev(a, b):
    return None if a is None or b is None or a <= EPS or b <= EPS else round(math.log2(a / b), 3)


# ── models ───────────────────────────────────────────────────────────────────────────────────────────────────────
class Models:
    def __init__(self, device):
        import cv2, onnxruntime as ort, torch
        self.cv2, self.torch, self.device = cv2, torch, device
        self.yunet = find("models--opencv--face_detection_yunet/snapshots/*/face_detection_yunet_2023mar.onnx")
        so = ort.SessionOptions(); so.log_severity_level = 3
        self.arc_path = find("models--fal--AuraFace-v1/snapshots/*/glintr100.onnx")
        self.arc = ort.InferenceSession(self.arc_path, so, providers=["CPUExecutionProvider"])
        from mediapipe.tasks import python as mpt
        from mediapipe.tasks.python import vision
        import mediapipe as mp
        self.mp = mp
        self.mesh = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
            base_options=mpt.BaseOptions(model_asset_path=FACE_TASK), running_mode=vision.RunningMode.IMAGE, num_faces=1))
        from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor, Sam2Model, Sam2Processor
        self.gd = AutoModelForZeroShotObjectDetection.from_pretrained(GDINO).to(device).eval()
        self.gdp = AutoProcessor.from_pretrained(GDINO)
        self.sam = Sam2Model.from_pretrained(SAM).to(device).eval()
        self.samp = Sam2Processor.from_pretrained(SAM)
        from moge.model.v2 import MoGeModel
        self.moge_path = find("models--Ruicheng--moge-2-vitl-normal/snapshots/*/model.pt")
        self.moge = MoGeModel.from_pretrained(self.moge_path).to(device).eval()
        self.files = [self.yunet, self.arc_path, FACE_TASK, self.moge_path,
                      *glob.glob(os.path.join(HUB, "models--IDEA-Research--grounding-dino-base/snapshots/*/model.safetensors")),
                      *glob.glob(os.path.join(HUB, "models--facebook--sam2.1-hiera-large/snapshots/*/model.safetensors"))]

    def faces(self, img, min_score=0.8):
        """YuNet at three scales (big faces are found downscaled, small ones upscaled); best score wins an overlap."""
        cv2 = self.cv2
        bgr0 = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        H, W = bgr0.shape[:2]
        cands = []
        for L in (480, 800, 1600):
            s = L / max(W, H)
            bgr = cv2.resize(bgr0, (int(W * s), int(H * s)), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC)
            det = cv2.FaceDetectorYN.create(self.yunet, "", (bgr.shape[1], bgr.shape[0]), min_score, 0.3, 5000)
            _, rows = det.detect(bgr)
            for r in (rows if rows is not None else []):
                r = r.copy(); r[:14] /= s; cands.append(r)
        cands.sort(key=lambda r: -r[14])
        keep = []
        for r in cands:
            b = [r[0], r[1], r[0] + r[2], r[1] + r[3]]
            if any(overlap(b, k["box"]) > 0.5 for k in keep):
                continue
            keep.append({"box": [float(x) for x in b], "lm5": r[4:14].reshape(5, 2).astype(np.float32), "score": float(r[14])})
        return keep

    def landmarks(self, img, box):
        """MediaPipe face mesh on a crop around the YuNet box (it misses small faces on the whole frame)."""
        cv2 = self.cv2
        H, W = img.shape[:2]
        x0, y0, x1, y1 = box
        cx, cy, s = (x0 + x1) / 2, (y0 + y1) / 2, max(x1 - x0, y1 - y0) * 0.9
        X0, Y0, X1, Y1 = int(max(0, cx - s)), int(max(0, cy - s)), int(min(W, cx + s)), int(min(H, cy + s))
        crop = img[Y0:Y1, X0:X1]
        if crop.size == 0:
            return None
        k = max(1.0, 384 / max(crop.shape[:2]))
        crop = cv2.resize(crop, (int(crop.shape[1] * k), int(crop.shape[0] * k)), interpolation=cv2.INTER_CUBIC) if k > 1 else crop
        res = self.mesh.detect(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=np.ascontiguousarray(crop)))
        if not res.face_landmarks:
            return None
        pts = np.array([[p.x * crop.shape[1] / k + X0, p.y * crop.shape[0] / k + Y0] for p in res.face_landmarks[0]], np.float32)
        return pts

    def embed(self, img, lm5):
        cv2 = self.cv2
        M, _ = cv2.estimateAffinePartial2D(lm5, ARC_DST, method=cv2.LMEDS)
        crop = cv2.warpAffine(img, M, (112, 112), borderValue=0).astype(np.float32)
        x = ((crop - 127.5) / 127.5).transpose(2, 0, 1)[None]
        e = self.arc.run(None, {self.arc.get_inputs()[0].name: x})[0][0]
        return e / (np.linalg.norm(e) + EPS)

    def people(self, pil):
        torch = self.torch
        W, H = pil.size
        with torch.inference_mode():
            inp = self.gdp(images=pil, text="person.", return_tensors="pt").to(self.device)
            out = self.gd(**inp)
            res = self.gdp.post_process_grounded_object_detection(out, inp.input_ids, threshold=0.30, text_threshold=0.25, target_sizes=[(H, W)])[0]
        return [(float(s), [float(v) for v in b]) for s, b in zip(res["scores"], res["boxes"])]

    def mask(self, pil, box):
        torch = self.torch
        with torch.inference_mode():
            inp = self.samp(images=pil, input_boxes=[[box]], return_tensors="pt").to(self.device)
            out = self.sam(**inp, multimask_output=False)
            m = self.samp.post_process_masks(out.pred_masks.cpu(), inp["original_sizes"])[0]
        m = np.asarray(m.numpy() if hasattr(m, "numpy") else m)
        return m.reshape(-1, m.shape[-2], m.shape[-1])[0].astype(bool)

    def depth(self, img):
        torch = self.torch
        x = torch.tensor(img, dtype=torch.float32, device=self.device).permute(2, 0, 1) / 255.0
        with torch.inference_mode():
            out = self.moge.infer(x, use_fp16=str(self.device).startswith("cuda"))
        d = out["depth"].float().cpu().numpy()
        valid = out["mask"].cpu().numpy().astype(bool) if "mask" in out else np.isfinite(d)
        return d, valid & np.isfinite(d)


def overlap(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    return ix * iy / max(EPS, min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])))


def poly_mask(shape, pts, cv2):
    m = np.zeros(shape[:2], np.uint8)
    cv2.fillPoly(m, [np.round(pts).astype(np.int32)], 1)
    return m.astype(bool)


def lm5_from_mesh(p):
    """Five ArcFace points from the mesh: eye centres (irises), nose tip, mouth corners — in image left-to-right order."""
    a, b = p[468], p[473]
    left, right = (a, b) if a[0] < b[0] else (b, a)
    m1, m2 = p[61], p[291]
    ml, mr = (m1, m2) if m1[0] < m2[0] else (m2, m1)
    return np.array([left, right, p[1], ml, mr], np.float32)


# ── one frame ────────────────────────────────────────────────────────────────────────────────────────────────────
def frame_measure(M, img, t, ref_emb):
    from PIL import Image
    cv2 = M.cv2
    H, W = img.shape[:2]
    Ys, Yd = luminances(img)
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    logl = np.log(Ys + 1e-3).astype(np.float32)
    lap = cv2.Laplacian(logl, cv2.CV_32F, ksize=3)
    lap8 = cv2.Laplacian(gray, cv2.CV_64F)
    out = {"t": round(t, 3), "valid": False}
    faces = M.faces(img)
    if not faces:
        out["reason"] = "no face"
        return out, None
    f = max(faces, key=lambda x: (x["box"][2] - x["box"][0]) * (x["box"][3] - x["box"][1]))
    mesh = M.landmarks(img, f["box"])
    if mesh is None:
        out["reason"] = "no face mesh"
        return out, None
    oval = mesh[FACE_OVAL]
    c = oval.mean(0)
    skin = poly_mask(img.shape, c + (oval - c) * 0.88, cv2)          # inner 88 %: off the hairline and the jaw edge
    # Light is read on the upper face only (forehead, round the eyes, cheeks down to the nose tip), cut along the face's
    # own axis (nose bridge → chin), so a tilted head is cut level with its nose: a cup or a hand raised to the mouth
    # covers the lower face while the mesh still draws it (9.12, A sipping; Codex x157).
    a, b = mesh[6], mesh[152]
    yy, xx = np.mgrid[0:H, 0:W]
    axis = (b - a) / max(EPS, float(np.linalg.norm(b - a)))
    along = (xx - a[0]) * axis[0] + (yy - a[1]) * axis[1]
    skin &= along <= float((mesh[1] - a) @ axis)
    for part in (EYE_A, EYE_B, LIPS):
        hull = cv2.convexHull(mesh[part]).reshape(-1, 2)
        hc = hull.mean(0)
        skin &= ~poly_mask(img.shape, hc + (hull - hc) * 1.25, cv2)
    clipped = img.max(-1) >= CLIP
    if skin.sum() < 80:
        out["reason"] = "face too small"
        return out, None
    sk = skin & ~clipped
    # Primary numbers use every pixel of a region (medians); the same without clipped pixels is kept beside them, with
    # the clipped share, so nothing is removed silently (Codex x157).
    face_s, face_d = float(np.median(Ys[skin])), float(np.median(Yd[skin]))
    face_u = float(np.median(Ys[sk])) if sk.sum() >= 40 else None
    # the face's two screen halves, split along the nose bridge → chin line; signed (screen-left over screen-right)
    side = (b[0] - a[0]) * (yy - a[1]) - (b[1] - a[1]) * (xx - a[0])     # > 0: screen-left of the line when b is below a
    left, right = skin & (side > 0), skin & (side <= 0)
    half = {"leftPixels": int(left.sum()), "rightPixels": int(right.sum())}
    if left.sum() > 30 and right.sum() > 30:
        l, r = float(np.median(Ys[left])), float(np.median(Ys[right]))
        half.update({"leftYlin": round(l, 5), "rightYlin": round(r, 5), "screenLeftOverRightEv": ev(l, r)})
    # people and the subject's mask
    pil = Image.fromarray(img)
    ppl = M.people(pil)
    fx = ((f["box"][0] + f["box"][2]) / 2, (f["box"][1] + f["box"][3]) / 2)
    subj = [p for p in ppl if p[1][0] <= fx[0] <= p[1][2] and p[1][1] <= fx[1] <= p[1][3]]
    subj_box = max(subj, key=lambda p: p[0])[1] if subj else None
    person_all = np.zeros((H, W), bool)
    subj_mask = None
    for s_, bx in ppl:
        m = M.mask(pil, bx)
        person_all |= m
        if bx is subj_box:
            subj_mask = m
    # The subject's mask must hold the face (else it is not trusted and only the face is the subject).
    mask_ok = subj_mask is not None and (subj_mask & skin).sum() >= 0.5 * skin.sum() and skin.sum() < subj_mask.sum() < 0.85 * H * W
    if not mask_ok:
        subj_mask = None
    r = max(1, int(round(DILATE * math.hypot(W, H))))
    ker = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    person_dil = cv2.dilate((person_all | skin).astype(np.uint8), ker).astype(bool)
    depth, dvalid = M.depth(img)
    dvalid &= depth > 0
    fdv = skin & dvalid
    # "Behind the subject" is measured from the face's own depth (the subject's plane); the person mask's depth is kept
    # beside it as a check. Too little valid depth → no background number, never a different background (Codex x157).
    face_depth = float(np.median(depth[fdv])) if fdv.sum() >= 50 else None
    subj_depth = float(np.median(depth[subj_mask & dvalid])) if subj_mask is not None and (subj_mask & dvalid).sum() >= 200 else None
    not_person = ~person_dil
    diag = {"subjectMaskOk": bool(mask_ok), "faceDepth": round(face_depth, 4) if face_depth else None, "subjectMaskDepth": round(subj_depth, 4) if subj_depth else None,
            "validDepthShare": round(float(dvalid.mean()), 3), "notPersonShare": round(float(not_person.mean()), 3)}
    res = {"valid": True, "face": {"box": [round(v / W if i % 2 == 0 else v / H, 4) for i, v in enumerate(f["box"])], "pixels": int(skin.sum()),
           "clippedShare": round(float((skin & clipped).sum() / max(1, skin.sum())), 4),
           "Ylin": round(face_s, 5), "Ydisp": round(face_d, 5), "YlinUnclipped": round(face_u, 5) if face_u else None, "halves": half}, "regions": diag}
    bg = None
    if face_depth is None or dvalid.mean() < 0.5:
        res["background"] = None
        res["backgroundReason"] = "too little valid depth on the face or in the frame"
    else:
        bg = not_person & dvalid & (depth > BEHIND * face_depth)
        diag["behindShare"] = round(float(bg.mean()), 3)
        if bg.sum() < 200:
            res["background"] = None
            res["backgroundReason"] = "too little background behind the subject"
            bg = None
    if bg is not None:
        bs, bd = float(np.median(Ys[bg])), float(np.median(Yd[bg]))
        bu = bg & ~clipped
        bsu = float(np.median(Ys[bu])) if bu.sum() >= 200 else None
        p90 = float(np.percentile(Ys[bg], 90))
        res["background"] = {"pixels": int(bg.sum()), "share": round(float(bg.mean()), 3), "clippedShare": round(float((bg & clipped).sum() / bg.sum()), 4),
                             "Ylin": round(bs, 5), "Ydisp": round(bd, 5), "p90lin": round(p90, 5),
                             "evFaceOverBg": ev(face_s, bs), "evFaceOverBgDisplay": ev(face_d, bd), "evFaceOverBgP90": ev(face_s, p90),
                             "evFaceOverBgUnclipped": ev(face_u, bsu),
                             # diagnostic only (texture-dependent, not a gate): background detail against face detail
                             "diagDetailVsFace": round(float(np.mean(np.abs(lap[bg]))) / max(EPS, float(np.mean(np.abs(lap[skin])))), 3),
                             "diagLaplacianVar": round(float(lap8[bg].var()), 2)}
    if not_person.sum() >= 200:
        res["notPerson"] = {"share": round(float(not_person.mean()), 3), "evFaceOverRest": ev(face_s, float(np.median(Ys[not_person])))}
    res["frame"] = {"p02lin": round(float(np.percentile(Ys, 2)), 5), "p50lin": round(float(np.median(Ys)), 5), "p99lin": round(float(np.percentile(Ys, 99)), 5),
                    "evFaceOverBlack": ev(face_s, float(np.percentile(Ys, 2))), "clipped": round(float(clipped.mean()), 4),
                    "black8bit": int(np.percentile(gray, 2))}
    top = mesh[10]; chin = mesh[152]
    fh = float(chin[1] - top[1])
    head_top = float(top[1] - 0.35 * fh)
    res["framing"] = {"faceHeight": round(fh / H, 4), "headHeight": round((chin[1] - head_top) / H, 4), "headTop": round(head_top / H, 4),
                      "chin": round(float(chin[1]) / H, 4), "faceCentreX": round(float(c[0]) / W, 4), "faceCentreY": round(float(c[1]) / H, 4),
                      "personBox": [round(v / (W if i % 2 == 0 else H), 4) for i, v in enumerate(subj_box)] if subj_box else None,
                      "people": len(ppl), "faces": len(faces)}
    if ref_emb is not None:
        l5 = lm5_from_mesh(mesh)
        ed = float(np.linalg.norm(l5[1] - l5[0])) or 1.0
        yaw = float((l5[2][0] - (l5[0][0] + l5[1][0]) / 2) / ed)
        e = M.embed(img, l5)
        res["identity"] = {"cosine": round(float(np.dot(e, ref_emb)), 4), "yaw": round(yaw, 3), "frontal": abs(yaw) <= 0.35}
    out.update(res)
    masks = {"skin": skin, "bg": bg if bg is not None else np.zeros((H, W), bool), "person": person_all | skin}
    return out, masks


def camera(M, imgs, masks):
    """EXPERIMENTAL (not a gate): background similarity transform of every sampled frame against the first (ORB +
    RANSAC on non-person pixels). A fit counts only with enough inliers spread over the frame; zoom is the median of
    the valid fits' scale, never one frame (Codex x157: a 16-inlier homography read as 27 % zoom)."""
    cv2 = M.cv2
    orb = cv2.ORB_create(3000)
    g0 = cv2.cvtColor(imgs[0], cv2.COLOR_RGB2GRAY)
    H, W = g0.shape
    m0 = (~masks[0]["person"]).astype(np.uint8) * 255 if masks[0] is not None else None
    k0, d0 = orb.detectAndCompute(g0, m0)
    out = []
    for img, mk in zip(imgs[1:], masks[1:]):
        g = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
        k1, d1 = orb.detectAndCompute(g, (~mk["person"]).astype(np.uint8) * 255 if mk is not None else None)
        if d0 is None or d1 is None or len(k0) < 40 or len(k1) < 40:
            out.append({"valid": False, "reason": "too few features"}); continue
        mt = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(d0, d1)
        if len(mt) < 40:
            out.append({"valid": False, "reason": "too few matches"}); continue
        A = np.float32([k0[m.queryIdx].pt for m in mt]); B = np.float32([k1[m.trainIdx].pt for m in mt])
        T, inl = cv2.estimateAffinePartial2D(A, B, method=cv2.RANSAC, ransacReprojThreshold=2.0, maxIters=4000, confidence=0.995)
        if T is None:
            out.append({"valid": False, "reason": "no fit"}); continue
        inl = inl.ravel().astype(bool)
        P = A[inl]
        spread = (np.ptp(P[:, 0]) / W, np.ptp(P[:, 1]) / H) if len(P) else (0, 0)
        ok = inl.sum() >= 40 and inl.mean() >= 0.4 and min(spread) >= 0.3
        sc = math.hypot(T[0, 0], T[1, 0])
        out.append({"valid": bool(ok), "scale": round(sc, 4), "dx": round(T[0, 2] / W, 4), "dy": round(T[1, 2] / H, 4), "inliers": int(inl.sum()),
                    "inlierRatio": round(float(inl.mean()), 3), "spread": [round(spread[0], 3), round(spread[1], 3)]})
    good = [o for o in out if o.get("valid")]
    return {"experimental": True, "vsFirst": out, "validFits": len(good),
            "zoomMedian": round(float(np.median([o["scale"] - 1 for o in good])), 4) if good else None,
            "zoomLast": round(good[-1]["scale"] - 1, 4) if good else None,
            "shiftMedian": round(float(np.median([math.hypot(o["dx"], o["dy"]) for o in good])), 4) if good else None}


def whole_clip(frames, fps):
    """Cheap measures on every frame: brightness steadiness and cuts."""
    means, hists = [], []
    for img in frames[:: 1]:
        Ys, _ = luminances(img[::2, ::2])
        means.append(float(Ys.mean()))
        g = (0.299 * img[..., 0] + 0.587 * img[..., 1] + 0.114 * img[..., 2]).astype(np.uint8)
        h = np.bincount(g[::2, ::2].ravel() // 8, minlength=32).astype(np.float32); hists.append(h / h.sum())
    m = np.array(means)
    evs = np.log2(np.maximum(m, EPS) / np.median(m))
    d = [0.5 * float(np.abs(hists[i] - hists[i - 1]).sum()) for i in range(1, len(hists))]
    cuts = [round(i / fps, 3) for i, x in enumerate(d, start=1) if x > 0.35]
    # whole-frame brightness (subject motion moves it too — not a light-steadiness measure) and cut candidates (experimental)
    return {"frames": len(frames), "globalMeanBrightnessRangeEv": round(float(evs.max() - evs.min()), 3), "globalMeanBrightnessStdEv": round(float(evs.std()), 3),
            "cutCandidates": cuts, "experimental": ["cutCandidates"]}


def summary(vals):
    v = [x for x in vals if x is not None]
    if not v:
        return None
    a = np.array(v, float)
    return {"median": round(float(np.median(a)), 4), "p05": round(float(np.percentile(a, 5)), 4), "p95": round(float(np.percentile(a, 95)), 4), "n": len(v)}


def sheet(imgs, masks, ms, dst):
    from PIL import Image, ImageDraw
    pick = [i for i in np.linspace(0, len(imgs) - 1, 5).round().astype(int)]
    tiles = []
    for i in pick:
        im = imgs[i].astype(np.float32).copy()
        mk = masks[i]
        if mk is not None:
            im[mk["skin"]] = im[mk["skin"]] * 0.5 + np.array([0, 255, 0]) * 0.5
            im[mk["bg"]] = im[mk["bg"]] * 0.6 + np.array([0, 90, 255]) * 0.4
            edge = mk["person"] ^ np.roll(mk["person"], 1, 0)
            im[edge] = [255, 40, 40]
        t = Image.fromarray(im.clip(0, 255).astype(np.uint8))
        d = ImageDraw.Draw(t)
        m = ms[i]
        txt = f"t={m['t']}"
        if m.get("valid") and m.get("background"):
            txt += f"  face/bg {m['background']['evFaceOverBg']} EV"
        d.text((6, 6), txt, fill=(255, 255, 0))
        tiles.append(t)
    W, H = tiles[0].size
    s = Image.new("RGB", (W * 3, H * 2), (20, 20, 20))
    for j, t in enumerate(tiles):
        s.paste(t, ((j % 3) * W, (j // 3) * H))
    s.save(dst, quality=88)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--ref-face", default=None, help="reference picture of the character (identity)")
    ap.add_argument("--out", required=True, help="sidecar JSON path (a contact sheet is written beside it)")
    ap.add_argument("--device", default=os.environ.get("MEASURE_DEVICE", "cuda:1"))
    ap.add_argument("--step", type=float, default=0.5)
    ap.add_argument("--label", default=None)
    ap.add_argument("--generation", default=None, help="Director generation id of the clip")
    ap.add_argument("--trace", default=None, help="Astra trace id of the run that wrote its prompt")
    a = ap.parse_args()
    t0 = time.time()
    src = Path(a.video).resolve()
    cache_p = Path(a.out).parent / ".hashes.json"
    try:
        hcache = json.loads(cache_p.read_text())
    except Exception:
        hcache = {}
    info = probe(src)
    frames, assumed = decode(src, info)
    fps = info["fps"]
    M = Models(a.device)
    ref_emb = None
    ref_note = None
    if a.ref_face:
        from PIL import Image
        ref = np.asarray(Image.open(a.ref_face).convert("RGB"))
        rf = M.faces(ref)
        mesh = M.landmarks(ref, max(rf, key=lambda x: (x["box"][2] - x["box"][0]) * (x["box"][3] - x["box"][1]))["box"]) if rf else None
        if mesh is not None:
            ref_emb = M.embed(ref, lm5_from_mesh(mesh))          # the same alignment path as the clip's faces
        else:
            ref_note = "no face (mesh) found in the reference picture"
    idx = sorted(set([int(round(k * a.step * fps)) for k in range(int(len(frames) / fps / a.step) + 1)] + [len(frames) - 1]))
    idx = [i for i in idx if 0 <= i < len(frames)]
    ms, masks, imgs = [], [], []
    for i in idx:
        m, mk = frame_measure(M, frames[i], i / fps, ref_emb)
        ms.append(m); masks.append(mk); imgs.append(frames[i])
    valid = [m for m in ms if m.get("valid")]
    bgv = [m for m in valid if m.get("background")]
    clip = {
        "evFaceOverBg": summary([m["background"]["evFaceOverBg"] for m in bgv]),
        "evFaceOverBgDisplay": summary([m["background"]["evFaceOverBgDisplay"] for m in bgv]),
        "evFaceOverBgP90": summary([m["background"]["evFaceOverBgP90"] for m in bgv]),
        "evFaceOverRest": summary([m.get("notPerson", {}).get("evFaceOverRest") for m in valid]),
        "evFaceOverBgUnclipped": summary([m["background"]["evFaceOverBgUnclipped"] for m in bgv]),
        "screenLeftOverRightEv": summary([m["face"]["halves"].get("screenLeftOverRightEv") for m in valid]),
        "faceClippedShare": summary([m["face"]["clippedShare"] for m in valid]),
        "bgClippedShare": summary([m["background"]["clippedShare"] for m in bgv]),
        "evFaceOverBlack": summary([m["frame"]["evFaceOverBlack"] for m in valid]),
        "black8bit": summary([m["frame"]["black8bit"] for m in valid]),
        "clipped": summary([m["frame"]["clipped"] for m in valid]),
        "diagBgDetailVsFace": summary([m["background"]["diagDetailVsFace"] for m in bgv]),
        "diagBgLaplacianVar": summary([m["background"]["diagLaplacianVar"] for m in bgv]),
        "bgShare": summary([m["background"]["share"] for m in bgv]),
        "faceHeight": summary([m["framing"]["faceHeight"] for m in valid]),
        "headHeight": summary([m["framing"]["headHeight"] for m in valid]),
        "headTop": summary([m["framing"]["headTop"] for m in valid]),
        "faceCentreX": summary([m["framing"]["faceCentreX"] for m in valid]),
        "identityCosine": summary([m.get("identity", {}).get("cosine") for m in valid]),
        "identityCosineFrontal": summary([m["identity"]["cosine"] for m in valid if m.get("identity", {}).get("frontal")]),
        "coverage": {"sampled": len(ms), "face": len(valid), "background": len(bgv)},
    }
    try:
        clip["camera"] = camera(M, imgs, masks)
    except Exception as e:  # camera never fails the clip
        clip["camera"] = {"error": str(e)[:200]}
    clip["whole"] = whole_clip(frames, fps)
    sl = (clip["screenLeftOverRightEv"] or {}).get("median")
    clip["brighterSide"] = None if sl is None or abs(sl) < 0.1 else "screen-left" if sl > 0 else "screen-right"
    clip["gates"] = ["evFaceOverBg", "screenLeftOverRightEv"]          # the only numbers frozen for gates in v1
    import importlib.metadata as md
    pk = {p: md.version(p) for p in ("torch", "transformers", "mediapipe", "opencv-python-headless", "onnxruntime", "numpy") if _has(md, p)}
    code = Path(__file__).resolve()
    git = subprocess.run(["git", "-C", str(code.parent), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip() or None
    dirty = bool(subprocess.run(["git", "-C", str(code.parent), "status", "--porcelain", "--", str(code)], capture_output=True, text=True).stdout.strip()) if git else None
    ffv = subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True).stdout.splitlines()[0]
    result = {
        "profile": PROFILE, "label": a.label,
        "video": {"path": str(src), "sha256": sha256_file(str(src), hcache), "bytes": src.stat().st_size, "probe": info, "colour": assumed,
                  "variant": "provider-clean" if re.search(r"-\d+\.(mp4|mov|webm)$", src.name) else "delivered"},
        "reference": {"face": a.ref_face, "sha256": sha256_file(a.ref_face, hcache) if a.ref_face else None, "note": ref_note},
        "links": {"generation": a.generation, "trace": a.trace},
        "provenance": {"code": str(code), "codeSha256": sha256_file(str(code), hcache), "git": git, "gitDirty": dirty, "device": a.device,
                       "packages": pk, "models": {os.path.relpath(p, HUB) if p.startswith(HUB) else p: sha256_file(p, hcache) for p in M.files},
                       "ffmpeg": ffv, "decodeFilter": VF,
                       "linear": {"scene": "inverse BT.709 OETF", "display": "idealised gamma 2.4 display-linear (no display black)", "luma": "Rec.709 Y on linear RGB"},
                       "clipped": f"any channel >= {CLIP} after full-range expansion",
                       "regions": {"face": "MediaPipe face oval, inner 88 %, above the nose tip along the face axis, minus eyes, brows and lips; all pixels (unclipped variant beside)",
                                   "background": f"not any person (SAM 2.1 on Grounding DINO 'person' plus the face, grown by {DILATE * 100:.1f} % of the diagonal as a radius) and deeper than {BEHIND} x the face's median MoGe-2 depth; all pixels (unclipped variant beside); no number when depth is missing"},
                       "sampleStep": a.step, "seconds": round(time.time() - t0, 1)},
        "clip": clip, "frames": ms,
    }
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(result, indent=1, default=_plain))
    try:
        cache_p.write_text(json.dumps(hcache))
    except Exception:
        pass
    sheet(imgs, masks, ms, str(Path(a.out).with_suffix(".jpg")))
    print(json.dumps({"label": a.label, "evFaceOverBg": clip["evFaceOverBg"], "screenLeftOverRightEv": clip["screenLeftOverRightEv"], "coverage": clip["coverage"], "seconds": result["provenance"]["seconds"]}, default=_plain))
    M.mesh.close()


def _plain(o):
    if isinstance(o, np.generic):
        return o.item()
    if isinstance(o, np.ndarray):
        return o.tolist()
    raise TypeError(type(o).__name__)


def _has(md, p):
    try:
        md.version(p); return True
    except Exception:
        return False


if __name__ == "__main__":
    main()
