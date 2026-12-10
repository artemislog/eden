"""Persistent offline Kokoro TTS worker using newline-delimited JSON."""
from __future__ import annotations

import base64
import io
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro
from misaki import ja


HERE = Path(__file__).resolve().parent
kokoro = Kokoro(str(HERE / "kokoro-v1.0.onnx"), str(HERE / "voices-v1.0.bin"))
g2p = ja.JAG2P()

# Original voice profiles built from the bundled Kokoro Japanese voices: (style, speed, pitch).
# pitch < 1 lowers the voice: synthesize faster by 1/pitch, then stretch the waveform back to the same pace.
profiles = {
    # Jarvis: calm male — jm_kumo only, slightly lowered.
    "jarvis": (kokoro.get_voice_style("jm_kumo"), 1.0, 0.93),
    "raphael": (0.72 * kokoro.get_voice_style("jf_tebukuro") + 0.28 * kokoro.get_voice_style("jf_alpha"), 1.18, 1.0),
    # Ciel: feminine but androgynous — a little of the male voice under jf_alpha.
    "ciel": (0.72 * kokoro.get_voice_style("jf_alpha") + 0.28 * kokoro.get_voice_style("jm_kumo"), 1.05, 1.0),
    # v2.0 (2026-11-13): 追加人格。既定値は voice.mjs の VOICE_DEFAULTS と同じ。
    "cardinal": (kokoro.get_voice_style("jm_kumo"), 1.0, 0.88),
    "shion": (0.7 * kokoro.get_voice_style("jf_nezumi") + 0.3 * kokoro.get_voice_style("jf_alpha"), 1.05, 1.04),
    "artemis": (kokoro.get_voice_style("jf_gongitsune"), 1.1, 1.0),
    "abyss": (0.8 * kokoro.get_voice_style("jm_kumo") + 0.2 * kokoro.get_voice_style("jf_tebukuro"), 0.95, 0.85),
}

# Caretta Deus speaks English: Kokoro's English voice with the bundled espeak phonemizer.
ENGLISH = {"caretta": ("bm_george", 1.0, "en-gb")}
LATIN = re.compile(r"[A-Za-z]")
KANA_KANJI = re.compile(r"[぀-ヿ一-鿿]")


def is_english(text: str) -> bool:
    return len(LATIN.findall(text)) > 3 * len(KANA_KANJI.findall(text))


# 2026-09-29: 画面の「声の調整」から来る設定（server.mjs の voice-settings.json）。無ければ上の既定値
JA_VOICES = {"jf_alpha", "jf_gongitsune", "jf_nezumi", "jf_tebukuro", "jm_kumo"}


def custom_profile(v):
    if not isinstance(v, dict) or v.get("base") not in JA_VOICES:
        return None
    style = kokoro.get_voice_style(v["base"])
    mix = min(max(float(v.get("mix", 0)), 0.0), 0.6)
    if v.get("blend") in JA_VOICES and v.get("blend") != v["base"] and mix > 0:
        style = (1 - mix) * style + mix * kokoro.get_voice_style(v["blend"])
    speed = min(max(float(v.get("speed", 1.0)), 0.6), 1.6)
    pitch = min(max(float(v.get("pitch", 1.0)), 0.8), 1.2)
    return style, speed, pitch


def lower_pitch(samples, pitch: float):
    if pitch == 1.0:
        return samples
    n = int(len(samples) / pitch)
    return np.interp(np.linspace(0, len(samples) - 1, n), np.arange(len(samples)), samples).astype(np.float32)


# Raphael's one-character openers are read wrongly by the dictionary (告→つげ, 否→いな, 問→とい).
READINGS = {"告": "こく", "否": "ひ", "問": "もん"}
OPENER = re.compile(r"(^|[。！？\n]\s*)([告否問])(?=[。、,])")


def fix_readings(text: str) -> str:
    return OPENER.sub(lambda m: m.group(1) + READINGS[m.group(2)], text)


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


emit({"type": "ready"})
for raw in sys.stdin:
    request_id = None
    try:
        request = json.loads(raw)
        request_id = request.get("id")
        text = str(request.get("text", "")).strip()[:700]
        mode = request.get("mode", "jarvis")
        if not text:
            raise ValueError("text is required")
        if mode in ENGLISH and is_english(text):
            name, speed, lang = ENGLISH[mode]
            samples, sample_rate = kokoro.create(text, voice=name, speed=speed, lang=lang)
        else:
            voice, speed, pitch = custom_profile(request.get("voice")) or profiles.get(mode, profiles["jarvis"])
            phonemes, _ = g2p(fix_readings(text))
            samples, sample_rate = kokoro.create(
                phonemes,
                voice=np.asarray(voice, dtype=np.float32),
                speed=speed / pitch,
                is_phonemes=True,
            )
            samples = lower_pitch(samples, pitch)
        wav = io.BytesIO()
        sf.write(wav, samples, sample_rate, format="WAV", subtype="PCM_16")
        emit({"id": request_id, "audio": base64.b64encode(wav.getvalue()).decode("ascii")})
    except Exception as exc:
        emit({"id": request_id, "error": str(exc)[:500]})
