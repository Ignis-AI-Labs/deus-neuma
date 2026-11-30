"""Semantic end-of-turn detection using Smart Turn v3.2 (pipecat-ai/smart-turn-v3, BSD-2-Clause).

Runs purely on CPU via ONNX Runtime (~12 ms, ~8.7 MB int8 weights, 0 VRAM) to distinguish
a natural mid-thought pause ([…]) from a completed turn
in hands-free open-mic conversations.

Fail-open by design: if the ONNX file is absent (e.g. minimal install) or disabled via
SMART_TURN_ENABLED=0, load_turn_detector() returns None and the /stream lane falls back
cleanly to Silero VAD silence duration alone.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

import numpy as np

SR = 16000
WINDOW_S = 8
WINDOW_SAMPLES = SR * WINDOW_S
DEFAULT_THRESHOLD = 0.5
DEFAULT_MAX_HOLD_MS = 2800
SMART_TURN_SHA256 = "2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f"

_DEFAULT_PATH = (
    Path(__file__).resolve().parent.parent
    / "_models"
    / "smart-turn-v3"
    / "smart-turn-v3.2-cpu.onnx"
)


def prepare_window(audio: np.ndarray, n_seconds: int = WINDOW_S, sample_rate: int = SR) -> np.ndarray:
    """Pure: keep the last n_seconds of 16 kHz float32 audio, left-padding with zeros if shorter."""
    samples = np.asarray(audio, dtype=np.float32).reshape(-1)
    max_samples = n_seconds * sample_rate
    if len(samples) > max_samples:
        return samples[-max_samples:]
    if len(samples) < max_samples:
        return np.pad(samples, (max_samples - len(samples), 0), mode="constant", constant_values=0.0)
    return samples


def acoustic_metrics(audio: np.ndarray, pause_count: int = 0, sample_rate: int = SR) -> dict:
    """Pure: lightweight vocal delivery features (duration, RMS dBFS, mid-thought pauses) for the brain/avatar."""
    samples = np.asarray(audio, dtype=np.float32).reshape(-1)
    n = len(samples)
    if n == 0:
        return {"durationMs": 0, "rmsDb": -96.0, "pauseCount": int(pause_count)}
    rms = float(np.sqrt(np.mean(samples * samples)))
    rms_db = round(20.0 * float(np.log10(max(rms, 1e-5))), 1)
    return {
        "durationMs": int(round(1000.0 * n / sample_rate)),
        "rmsDb": rms_db,
        "pauseCount": int(pause_count),
    }


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class SmartTurnDetector:
    """CPU-only ONNX semantic end-of-turn detector over raw 16 kHz audio."""

    def __init__(self, model_path: Path | str | None = None, verify_sha256: bool = True):
        import onnxruntime as ort
        from transformers import WhisperFeatureExtractor

        path = Path(model_path or os.environ.get("SMART_TURN_MODEL_PATH") or _DEFAULT_PATH)
        if not path.is_file():
            raise FileNotFoundError(f"Smart Turn v3 ONNX model not found: {path}")
        if verify_sha256 and path == _DEFAULT_PATH:
            got = _sha256(path)
            if got != SMART_TURN_SHA256:
                raise RuntimeError(f"Smart Turn v3 sha256 mismatch: {got} != {SMART_TURN_SHA256}")

        opts = ort.SessionOptions()
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        opts.inter_op_num_threads = 1
        opts.intra_op_num_threads = int(os.environ.get("SMART_TURN_THREADS", "4"))
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        opts.log_severity_level = 4

        self.path = path
        self.feature_extractor = WhisperFeatureExtractor(chunk_length=WINDOW_S)
        self.session = ort.InferenceSession(
            str(path), providers=["CPUExecutionProvider"], sess_options=opts,
        )
        # Warm once so the first real conversational pause has zero lazy-init jitter.
        self.predict_complete(np.zeros(SR, dtype=np.float32))

    def predict_complete(self, audio: np.ndarray) -> float:
        """Return P(turn_complete) in [0.0, 1.0] for the trailing 8 seconds of speech."""
        window = prepare_window(audio)
        inputs = self.feature_extractor(
            window,
            sampling_rate=SR,
            return_tensors="np",
            padding="max_length",
            max_length=WINDOW_SAMPLES,
            truncation=True,
            do_normalize=True,
        )
        feats = np.expand_dims(inputs.input_features.squeeze(0).astype(np.float32), axis=0)
        outputs = self.session.run(None, {"input_features": feats})
        return float(np.asarray(outputs[0]).reshape(-1)[0])


def load_turn_detector() -> SmartTurnDetector | None:
    """Load Smart Turn v3 if enabled and weights are on disk; otherwise return None (fail-open)."""
    if os.environ.get("SMART_TURN_ENABLED", "1") == "0":
        return None
    path = Path(os.environ.get("SMART_TURN_MODEL_PATH") or _DEFAULT_PATH)
    if not path.is_file():
        return None
    return SmartTurnDetector(path)
