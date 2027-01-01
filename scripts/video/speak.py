"""Narration for the demo video, spoken by Kokoro-82M (Apache-2.0) on this computer.

Usage: python scripts/video/speak.py MODEL_DIR OUTPUT_DIR [SEGMENT_ID ...]
With ids, only those segments are spoken again.
"""
import json
import pathlib
import sys

import soundfile
from kokoro_onnx import Kokoro

models, out = map(pathlib.Path, sys.argv[1:3])
out.mkdir(parents=True, exist_ok=True)
kokoro = Kokoro(str(models / "kokoro-v1.0.onnx"), str(models / "voices-v1.0.bin"))
segments = json.loads(pathlib.Path(__file__).with_name("segments.json").read_text(encoding="utf8"))
only = sys.argv[3:]
times = out / "seconds.json"
seconds = json.loads(times.read_text()) if only else {}
for s in segments:
    if only and s["id"] not in only:
        continue
    # The voice reads the year and the name better when they are spelled out.
    text = s["text"].replace("2005", "two thousand five").replace("Karaboga", "Kara-bo-ga")
    samples, rate = kokoro.create(text, voice="af_heart", speed=0.97, lang="en-us")
    soundfile.write(out / f"{s['id']}.wav", samples, rate)
    seconds[s["id"]] = len(samples) / rate
times.write_text(json.dumps(seconds, indent=1))
print(f"{sum(seconds.values()):.0f} s of speech")
