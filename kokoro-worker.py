"""
Kokoro worker for narrate.ts (dependencies: pyproject.toml). Started once
with `uv run kokoro-worker.py`, then takes one job per line on stdin and
answers with one line on stdout:

  in:  {"id": 1, "voice": "af_heart", "speed": 1.0, "gap": 0.6,
        "chunks": ["First paragraph.", "Second."], "out": "/tmp/x.wav"}
  out: {"id": 1, "progress": 0.5}                       (while working)
       {"id": 1, "ok": true, "duration": 12.3,
        "chunks": [[["First", 0.0, 0.31], ...], ...]}   (tokens, seconds)

Each chunk is a paragraph, heading or list item; `gap` seconds of silence
go between them. Token times are from the start of the whole file.
"""

import json
import os
import sys
import warnings

# Libraries print to stdout; keep it for the protocol alone.
protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", buffering=1)
sys.stdout = sys.stderr
warnings.filterwarnings("ignore")

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from kokoro import KPipeline  # noqa: E402

RATE = 24000
pipelines: dict[str, KPipeline] = {}


def send(message):
    protocol.write(json.dumps(message) + "\n")


def pipeline_for(voice: str) -> KPipeline:
    lang = voice[0]  # a: American English, b: British English
    if lang not in pipelines:
        pipelines[lang] = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M")
    return pipelines[lang]


def run(job):
    pipeline = pipeline_for(job["voice"])
    gap = np.zeros(int(RATE * job.get("gap", 0.6)), dtype=np.float32)
    parts = []
    offset = 0.0
    timed = []
    chunks = job["chunks"]
    for i, text in enumerate(chunks):
        tokens = []
        for result in pipeline(text, voice=job["voice"], speed=job["speed"]):
            if result.audio is None:
                continue
            audio = result.audio.numpy() if hasattr(result.audio, "numpy") else result.audio
            for t in result.tokens or []:
                if t.start_ts is None or t.end_ts is None:
                    continue
                tokens.append([t.text, round(offset + t.start_ts, 3), round(offset + t.end_ts, 3)])
            parts.append(audio)
            offset += len(audio) / RATE
        timed.append(tokens)
        if i < len(chunks) - 1:
            parts.append(gap)
            offset += len(gap) / RATE
        send({"id": job["id"], "progress": (i + 1) / len(chunks)})
    audio = np.concatenate(parts) if parts else np.zeros(1, dtype=np.float32)
    sf.write(job["out"], audio, RATE)
    return {"duration": round(len(audio) / RATE, 3), "chunks": timed}


send({"ready": True})
for line in sys.stdin:
    if not line.strip():
        continue
    job = json.loads(line)
    try:
        send({"id": job["id"], "ok": True, **run(job)})
    except Exception as error:  # report and keep serving
        send({"id": job["id"], "ok": False, "error": repr(error)})
