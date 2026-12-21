"""Offline, bounded sentence embeddings. This process receives text only."""

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Padding, Tokenizer, Truncation


def encode(directory, texts):
    paths = [directory / "model.onnx", directory / "tokenizer.json"]
    version = hashlib.sha256()
    for path in paths:
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                version.update(chunk)
    tokenizer = Tokenizer.from_file(str(paths[1]))
    tokenizer.padding = Padding()
    tokenizer.truncation = Truncation(max_length=128)
    tokenizer = tokenizer.compile()
    ort.disable_telemetry_events()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(paths[0]), opts, providers=["CPUExecutionProvider"]
    )
    vectors = []
    for offset in range(0, len(texts), 32):
        tokens = tokenizer.encode_batch(texts[offset : offset + 32])
        data = {
            key: np.asarray([getattr(t, attr) for t in tokens], dtype=np.int64)
            for key, attr in [
                ("input_ids", "ids"),
                ("attention_mask", "attention_mask"),
                ("token_type_ids", "type_ids"),
            ]
        }
        hidden = session.run(
            None, {x.name: data[x.name] for x in session.get_inputs()}
        )[0]
        pooled = (hidden * data["attention_mask"][:, :, None]).sum(axis=1)
        units = pooled / np.maximum(
            np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12
        )
        vectors.extend(np.rint(units * 127).astype(np.int8).tolist())
    return {"version": version.hexdigest(), "vectors": vectors}


if __name__ == "__main__":
    print(
        json.dumps(
            encode(Path(sys.argv[1]), json.load(sys.stdin)), separators=(",", ":")
        )
    )
