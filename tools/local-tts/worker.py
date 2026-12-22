"""
Hack the Dice local voice worker.

Keeps a voice-cloning TTS model loaded on the GPU and renders lines sent as
JSON, one request per stdin line, one JSON reply per stdout line. It is driven
by tools/voices-local.ts; run it by hand only to debug:

    python worker.py --engine chatterbox

Each speaker is cloned from its reference clip (the Gemini-rendered line
already in public/voice), so the local voices stay close to the Gemini cast.
Every line is rendered as several takes. Each take is transcribed with Whisper
and compared with the reference voice, and the best one is kept: a take that
mumbles, cuts off or drifts away from the character is thrown out.

Engines
  chatterbox  Chatterbox (MIT, 0.5B). Clone plus an "exaggeration" dial that the
              driver sets from the cast's beat style. Default.
  turbo       Chatterbox Turbo (MIT, 350M). Faster, supports [laugh] style tags,
              no exaggeration dial.

Nothing here touches the network except the first model download from
Hugging Face (cached under HF_HOME).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import traceback

# Keep stdout clean for the JSON protocol: everything else goes to stderr.
_PROTO = sys.stdout
sys.stdout = sys.stderr

import logging  # noqa: E402
import warnings  # noqa: E402

warnings.filterwarnings("ignore")
logging.getLogger().setLevel(logging.ERROR)
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

import numpy as np  # noqa: E402
import torch  # noqa: E402
import librosa  # noqa: E402
import soundfile as sf  # noqa: E402


def log(msg: str) -> None:
    print(f"[worker] {msg}", file=sys.stderr, flush=True)


def reply(obj: dict) -> None:
    _PROTO.write(json.dumps(obj) + "\n")
    _PROTO.flush()


# ---- Text helpers ------------------------------------------------------------

_ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
_TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def num_words(n: int) -> str:
    """4096 -> 'four thousand ninety six' (the 'and' is dropped on both sides)."""
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else " " + _ONES[n % 10])
    for size, name in ((10**9, "billion"), (10**6, "million"), (1000, "thousand"), (100, "hundred")):
        if n >= size:
            rest = n % size
            return num_words(n // size) + " " + name + ("" if rest == 0 else " " + num_words(rest))
    return str(n)


def norm_words(text: str) -> list[str]:
    t = text.lower()
    t = re.sub(r"<[^>]+>|\[[^\]]+\]|\*[^*]+\*", " ", t)
    t = t.replace("&", " and ").replace("%", " percent ")
    t = re.sub(r"(?<=\d),(?=\d{3})", "", t)  # 1,000 -> 1000
    t = re.sub(r"\d+", lambda m: f" {num_words(int(m.group(0)))} " if len(m.group(0)) < 10 else " ".join(m.group(0)), t)
    t = re.sub(r"\b([a-z])\.(?=[a-z]\.)", r"\1", t)  # K.E.Y. -> KEY-ish
    t = re.sub(r"(?<=[a-z])-(?=[a-z])", "", t)  # re-roll == reroll
    t = re.sub(r"[^a-z' ]+", " ", t)
    t = t.replace("'", "")
    return [w for w in t.split() if w and w != "and"]


def word_error_rate(ref: str, hyp: str) -> float:
    r, h = norm_words(ref), norm_words(hyp)
    if not r:
        return 0.0
    # Levenshtein over words.
    prev = list(range(len(h) + 1))
    for i, rw in enumerate(r, 1):
        cur = [i] + [0] * len(h)
        for j, hw in enumerate(h, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (rw != hw))
        prev = cur
    return prev[-1] / len(r)


# ---- Engine ------------------------------------------------------------------

class Engine:
    def __init__(self, kind: str, device: str, asr_model: str):
        self.kind = kind
        self.device = device
        t0 = time.time()
        if kind == "turbo":
            from chatterbox.tts_turbo import ChatterboxTurboTTS
            self.model = ChatterboxTurboTTS.from_pretrained(device=device)
        else:
            from chatterbox.tts import ChatterboxTTS
            self.model = ChatterboxTTS.from_pretrained(device=device)
        self.sr = self.model.sr
        log(f"{kind} loaded on {device} in {time.time() - t0:.1f}s")

        self.asr = None
        if asr_model and asr_model != "none":
            t0 = time.time()
            from transformers import pipeline
            self.asr = pipeline(
                "automatic-speech-recognition",
                model=asr_model,
                device=0 if device == "cuda" else -1,
                torch_dtype=torch.float16 if device == "cuda" else torch.float32,
            )
            log(f"whisper ({asr_model}) loaded in {time.time() - t0:.1f}s")

        self._ref_path: str | None = None
        self._ref_emb: np.ndarray | None = None
        self._ref_lufs: float | None = None
        self._ref_exag: float | None = None

    # -- reference voice --

    def use_reference(self, path: str, exaggeration: float) -> None:
        if path == self._ref_path and (self.kind == "turbo" or exaggeration == self._ref_exag):
            return
        if self.kind == "turbo":
            self.model.prepare_conditionals(looped_reference(path, 6.0))
        else:
            self.model.prepare_conditionals(path, exaggeration=exaggeration)
        if path != self._ref_path:
            wav16, _ = librosa.load(path, sr=16000)
            self._ref_emb = self.embed(wav16)
            self._ref_lufs = loudness(*librosa.load(path, sr=self.sr))
        self._ref_path = path
        self._ref_exag = exaggeration

    def embed(self, wav16: np.ndarray) -> np.ndarray:
        e = self.model.ve.embeds_from_wavs([wav16], sample_rate=16000)
        e = np.asarray(e).mean(axis=0)
        return e / (np.linalg.norm(e) + 1e-9)

    # -- one take --

    def synth(self, text: str, exaggeration: float, cfg: float, temperature: float) -> np.ndarray:
        with torch.inference_mode():
            if self.kind == "turbo":
                wav = self.model.generate(text, temperature=temperature)
            else:
                wav = self.model.generate(
                    text, exaggeration=exaggeration, cfg_weight=cfg, temperature=temperature,
                )
        return wav.squeeze(0).detach().cpu().numpy().astype(np.float32)

    def transcribe(self, wav: np.ndarray) -> str:
        if self.asr is None:
            return ""
        wav16 = librosa.resample(wav, orig_sr=self.sr, target_sr=16000)
        out = self.asr({"raw": wav16, "sampling_rate": 16000})
        return (out.get("text") or "").strip()


def looped_reference(path: str, min_secs: float) -> str:
    """Turbo refuses references under 5 s; repeat a short one, with small gaps, until it is long enough."""
    wav, sr = sf.read(path, dtype="float32")
    if wav.ndim > 1:
        wav = wav.mean(axis=1)
    if len(wav) >= sr * min_secs:
        return path
    out = path[:-4] + f"-loop{int(min_secs)}.wav"
    if not os.path.exists(out):
        gap = np.zeros(int(sr * 0.3), dtype=np.float32)
        parts: list[np.ndarray] = []
        total = 0
        while total < sr * min_secs:
            parts += [wav, gap]
            total += len(wav) + len(gap)
        sf.write(out, np.concatenate(parts), sr, subtype="PCM_16")
    return out


def loudness(wav: np.ndarray, sr: int) -> float | None:
    try:
        import pyloudnorm as pyln
        if len(wav) < sr * 0.5:
            return None
        v = pyln.Meter(sr).integrated_loudness(wav.astype(np.float64))
        return None if not math.isfinite(v) else float(v)
    except Exception:
        return None


def tidy(wav: np.ndarray, sr: int, target_lufs: float | None) -> np.ndarray:
    """Trim dead air, match the reference clip's loudness, add a short tail."""
    trimmed, idx = librosa.effects.trim(wav, top_db=42, frame_length=1024, hop_length=256)
    if len(trimmed) > sr * 0.2:
        pad_in, pad_out = int(sr * 0.04), int(sr * 0.12)
        start = max(0, idx[0] - pad_in)
        end = min(len(wav), idx[1] + pad_out)
        wav = wav[start:end]
    if target_lufs is not None:
        cur = loudness(wav, sr)
        if cur is not None:
            wav = wav * (10 ** ((target_lufs - cur) / 20))
    peak = float(np.max(np.abs(wav))) if len(wav) else 0.0
    if peak > 0.97:
        wav = wav * (0.97 / peak)
    fade = min(len(wav) // 4, int(sr * 0.01))
    if fade > 0:
        ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
        wav[:fade] *= ramp
        wav[-fade:] *= ramp[::-1]
    return wav


_SPELLED = re.compile(r"\b(?:[A-Za-z]-){2,}[A-Za-z]|\b(?:[A-Z]\.){2,}")


def spelled_out(text: str, heard: str) -> bool:
    """Whisper writes a word read letter by letter as Y-O-U or K.E.; the script never does."""
    return bool(_SPELLED.search(heard)) and not _SPELLED.search(text)


def score_take(wer: float, sim: float, secs: float, n_words: int) -> float:
    # Intelligibility first, then likeness to the reference voice, then pacing.
    s = sim - 1.6 * min(wer, 1.0)
    wps = n_words / max(secs, 0.1)
    if wps < 0.9 or wps > 5.2:  # stalled or rushed delivery
        s -= 0.25
    return s


def render(engine: Engine, req: dict) -> dict:
    text: str = req["text"]
    say: str = req.get("say") or text
    exag = float(req.get("exaggeration", 0.55))
    cfg = float(req.get("cfg", 0.5))
    temp = float(req.get("temperature", 0.8))
    takes = max(1, int(req.get("takes", 2)))
    max_takes = max(takes, int(req.get("max_takes", takes + 2)))
    wer_ok = float(req.get("wer_ok", 0.34))
    seed = int(req.get("seed", 0))

    engine.use_reference(req["ref"], exag)
    n_words = max(1, len(norm_words(text)))
    best = None
    tried = 0
    t0 = time.time()
    while tried < max_takes:
        torch.manual_seed(seed + tried * 7919)
        raw = engine.synth(say, exag, cfg, temp)
        tried += 1
        wav = tidy(raw, engine.sr, engine._ref_lufs)
        secs = len(wav) / engine.sr
        heard = engine.transcribe(wav)
        wer = word_error_rate(text, heard) if engine.asr is not None else 0.0
        sim = float(np.dot(engine.embed(librosa.resample(wav, orig_sr=engine.sr, target_sr=16000)), engine._ref_emb))
        spelled = spelled_out(text, heard)
        sc = score_take(wer, sim, secs, n_words) - (0.6 if spelled else 0.0)
        bad = wer > wer_ok or spelled
        take = {"wav": wav, "wer": wer, "sim": sim, "secs": secs, "heard": heard, "score": sc, "bad": bad}
        if best is None or sc > best["score"]:
            best = take
        # Stop once we have the requested takes and the best one is intelligible.
        if tried >= takes and not best["bad"]:
            break

    os.makedirs(os.path.dirname(req["out"]), exist_ok=True)
    tmp = req["out"] + ".tmp.wav"
    sf.write(tmp, best["wav"], engine.sr, subtype="PCM_16")
    os.replace(tmp, req["out"])
    return {
        "ok": True,
        "out": req["out"],
        "secs": round(best["secs"], 3),
        "wer": round(best["wer"], 3),
        "sim": round(best["sim"], 3),
        "heard": best["heard"],
        "takes": tried,
        "flagged": best["bad"],
        "elapsed": round(time.time() - t0, 2),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default="chatterbox", choices=["chatterbox", "turbo"])
    ap.add_argument("--device", default="auto")
    ap.add_argument("--asr", default="openai/whisper-base.en", help="'none' to skip the intelligibility check")
    args = ap.parse_args()

    device = args.device
    if device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cuda" and torch.version.hip and os.environ.get("HTD_TTS_MIOPEN", "0") != "1":
        # AMD's MIOpen kernels fail on some RDNA2 Windows builds
        # (miopenStatusUnknownError in conv/batchnorm). PyTorch's own GPU
        # kernels are fine for models this size. HTD_TTS_MIOPEN=1 opts back in.
        torch.backends.cudnn.enabled = False
    gpu = torch.cuda.get_device_name(0) if device == "cuda" else "cpu"
    log(f"torch {torch.__version__} on {gpu}")

    try:
        engine = Engine(args.engine, device, args.asr)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        reply({"ready": False, "error": f"{type(e).__name__}: {e}"})
        sys.exit(1)

    reply({"ready": True, "engine": args.engine, "device": gpu, "torch": torch.__version__, "sr": engine.sr})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as e:
            reply({"ok": False, "error": f"bad json: {e}"})
            continue
        if req.get("cmd") == "quit":
            break
        rid = req.get("id")
        try:
            res = render(engine, req)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            res = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        res["id"] = rid
        reply(res)


if __name__ == "__main__":
    main()
