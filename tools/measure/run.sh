#!/bin/bash
# director-measure on the stand: card B (cuda:1) unless another job holds it; the qc venv read-only; models offline.
#   tools/measure/run.sh <video> --out <json> [--ref-face <img>] [--label <name>]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export HF_HOME=/mnt/ml-data/stand/models/scale_check/hf HF_HUB_OFFLINE=1 TRANSFORMERS_VERBOSITY=error PYTHONWARNINGS=ignore TOKENIZERS_PARALLELISM=false
export LD_LIBRARY_PATH=/mnt/ml-data/stand/opt/gl/root/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
export MEASURE_GIT="$(git -C "$HERE" rev-parse --short HEAD 2>/dev/null || echo unknown)"
# Another job on card B (more than 3 GB beyond the idle ComfyUI reservation) → wait up to 10 minutes, never share the card.
for i in $(seq 1 60); do
  used=$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits -i 1 | tr -d ' ')
  [ "$used" -lt 3000 ] && break
  [ "$i" -eq 60 ] && { echo "card B busy (${used} MB) for 10 minutes; nothing measured" >&2; exit 3; }
  sleep 10
done
exec /mnt/ml-data/stand/venv-qc/bin/python "$HERE/measure.py" "$@"
