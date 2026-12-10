from pathlib import Path
from time import perf_counter

import soundfile as sf
from kokoro_onnx import Kokoro
from misaki import ja

HERE = Path(__file__).parent
text = "マスター、お待たせしました。シエルの準備は整っています。"
start = perf_counter()
g2p = ja.JAG2P()
phonemes, _ = g2p(text)
kokoro = Kokoro(str(HERE / "kokoro-v1.0.onnx"), str(HERE / "voices-v1.0.bin"))
samples, sample_rate = kokoro.create(phonemes, voice="jf_alpha", speed=0.96, is_phonemes=True)
sf.write(HERE / "test-ciel.wav", samples, sample_rate)
print({"seconds": round(perf_counter() - start, 3), "duration": round(len(samples) / sample_rate, 3), "rate": sample_rate, "phoneme_count": len(phonemes)})
