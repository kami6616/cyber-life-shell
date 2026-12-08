#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""测一段音频的 BPM / 时长 / 大概响度（librosa + numpy）。
用法:
  python bpm_cli.py <音频文件> [--json]

用 seed-vc 的 venv 跑：E:/DSH/home/free-work/seed-vc/.venv/Scripts/python.exe
音频格式 ffmpeg 能读的都行（mp3/m4a/wav/flac），不需要先转。
"""
import argparse
import json
import sys

import librosa
import numpy as np


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    try:
        y, sr = librosa.load(a.audio, sr=22050, mono=True)
    except Exception as e:  # noqa: BLE001
        print(f"读不了音频: {e}", file=sys.stderr)
        sys.exit(2)
    tempo, _ = librosa.beat.beat_track(y=y, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0])
    dur = float(len(y) / sr)
    rms = float(np.sqrt(np.mean(y ** 2)))
    peak = float(np.max(np.abs(y)))
    db_rms = 20 * np.log10(rms + 1e-9)
    db_peak = 20 * np.log10(peak + 1e-9)
    out = {
        "bpm": round(bpm, 1),
        "duration_sec": round(dur, 2),
        "rms_dbfs": round(float(db_rms), 1),
        "peak_dbfs": round(float(db_peak), 1),
    }
    print(json.dumps(out, ensure_ascii=False) if a.json else
          f"BPM={out['bpm']} 时长={out['duration_sec']}s 有效值={out['rms_dbfs']}dBFS 峰值={out['peak_dbfs']}dBFS")


if __name__ == "__main__":
    main()
