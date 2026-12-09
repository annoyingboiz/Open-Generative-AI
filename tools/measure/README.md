# director-measure — local clip measurement (profile v1)

Runs on the stand (2× RTX 3090), card B (`cuda:1`), with the stand's existing licensed models (see
`/mnt/ml-data/stand/tools/qc/LICENCES.md`) and the `venv-qc` Python environment, used read-only. Nothing is downloaded.

```
tools/measure/run.sh <clip.mp4> --out /mnt/ml-data/director-measure/<set>/<label>.json [--ref-face <character picture>] [--label <name>]
```

Output: a JSON sidecar (numbers per sampled frame and per clip, with video hash, code hash, git commit, package versions
and model hashes) and a contact sheet `<label>.jpg` showing the regions the numbers come from (green: face region,
blue: background behind the subject, red: people).

Rules (Codex x154, combined x156):
- measure the provider-clean file (`…-0.mp4`), not the delivered re-encode (`…-0-t1.mp4`);
- light in linear light, differences in EV (log2); scene-linear is the primary number, display-linear is kept beside it;
- the clip is the unit (median over sampled frames, p05/p95), never single frames;
- numbers from different profiles are never compared; a change of regions, models or formulas is a new profile.

Gate numbers in v1 (frozen): `evFaceOverBg` (scene-linear EV, all pixels; the unclipped variant is kept beside it) and
`screenLeftOverRightEv` (signed face halves). Everything else is recorded for diagnosis: background detail (texture
dependent), camera similarity fits and cut candidates are marked experimental. Input outside 8-bit BT.709 limited /
untagged constant-frame-rate video is refused. No background number is written when depth is missing.

Profile v1 measures: face over background EV (background = not a person and deeper than 1.25× the subject's depth),
background p90, face over the rest of the frame, the face's two halves, black floor and clipping, background detail
against face detail, face/head height and position, identity cosine to the reference (AuraFace), background
zoom/shift across the clip, brightness steadiness and cuts. About 20–30 s per 5-second 480p clip.
