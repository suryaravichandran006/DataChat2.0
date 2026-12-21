#!/usr/bin/env bash
set -euo pipefail
mkdir -p .local/encoder
python3 -m venv .local/science
.local/science/bin/python -m pip install -r backend/semantic.txt
.local/science/bin/python -m pip check
base=https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main
fetch_checked() {
  local path="$1" digest="$2" dest=".local/encoder/${1##*/}"
  if [[ ! -f "$dest" ]]; then
    curl --fail --location --proto '=https' --proto-redir '=https' --retry 3 "$base/$path" -o "$dest.part"
    echo "$digest  $dest.part" | shasum -a 256 -c -
    mv "$dest.part" "$dest"
  fi
  echo "$digest  $dest" | shasum -a 256 -c -
}
fetch_checked onnx/model.onnx 6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452
fetch_checked tokenizer.json be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037
