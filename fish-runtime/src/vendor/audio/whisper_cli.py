#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""本地 Whisper（faster-whisper，CPU）转写：音频 → 文本 + 时间轴 SRT。
用法:
  python whisper_cli.py <音频文件> [--out 目录] [--language zh] [--words]

模型默认用 E:/DSH/home/fish-runtime/models/faster-whisper-small（已下好，离线可跑）。
注意：跑之前用 seed-vc 的 venv：E:/DSH/home/free-work/seed-vc/.venv/Scripts/python.exe
"""
import argparse
import os
import sys

MODEL_DIR = r"E:\DSH\home\fish-runtime\models\faster-whisper-small"


def fmt_ts(sec):
    m, s = divmod(max(0.0, sec), 60)
    return f"{int(m):02d}:{s:06.3f}".replace(".", ",")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--out", default=None, help="输出目录，默认音频同目录")
    ap.add_argument("--language", default="zh")
    ap.add_argument("--model-dir", default=MODEL_DIR)
    ap.add_argument("--words", action="store_true", help="额外输出逐词时间")
    ap.add_argument("--vad", action="store_true", default=True)
    a = ap.parse_args()

    if not os.path.exists(a.audio):
        print(f"找不到音频: {a.audio}", file=sys.stderr)
        sys.exit(2)

    from faster_whisper import WhisperModel

    model = WhisperModel(a.model_dir, device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        a.audio, language=a.language, beam_size=5,
        vad_filter=a.vad, word_timestamps=a.words,
    )

    out_dir = a.out or os.path.dirname(os.path.abspath(a.audio))
    os.makedirs(out_dir, exist_ok=True)
    base = os.path.splitext(os.path.basename(a.audio))[0]
    txt_path = os.path.join(out_dir, base + ".txt")
    srt_path = os.path.join(out_dir, base + ".srt")
    words_path = os.path.join(out_dir, base + ".words.txt")

    lines, srt, words = [], [], []
    for i, s in enumerate(segments, 1):
        text = s.text.strip()
        if not text:
            continue
        lines.append(text)
        srt.append(f"{i}\n{fmt_ts(s.start)} --> {fmt_ts(s.end)}\n{text}\n")
        if a.words and getattr(s, "words", None):
            for w in s.words:
                words.append(f"{w.start:8.2f}\t{w.end:8.2f}\t{w.word.strip()}")

    with open(txt_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    with open(srt_path, "w", encoding="utf-8") as f:
        f.write("\n".join(srt))
    if words:
        with open(words_path, "w", encoding="utf-8") as f:
            f.write("\n".join(words) + "\n")

    print(f"语言={info.language} 时长={info.duration:.1f}s 句数={len(lines)}")
    print("文本:", txt_path)
    print("字幕:", srt_path)
    if words:
        print("逐词:", words_path)


if __name__ == "__main__":
    main()
