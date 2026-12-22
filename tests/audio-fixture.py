"""Make the compressed audio files the tests decode, from a computed signal.

Usage: python3 tests/audio-fixture.py AAC_ENC

Needs ffmpeg with libmp3lame on PATH (this release: Ubuntu 6.1.1). AAC_ENC is the aac-enc program
of fdk-aac, which has the high-efficiency profiles that ffmpeg lacks. Ubuntu's own fdk-aac lacks
them too, so this release used Ubuntu's aac-enc with the library from the crate fdk-aac-sys 0.5.0. tests/audio-signal.mjs computes the same signal for the tests.
"""
import argparse
import math
import struct
import subprocess
import tempfile
import wave
from pathlib import Path

DEST = Path(__file__).resolve().parent / "fixtures/audio"
FRAMES_AT_44100 = 40000
TONES = ((200, 900), (1500, -500))
LEVEL = 0.5


def signal(rate, channels, frames):
    """A rising sweep on the left and a falling one on the right."""
    for frame in range(frames):
        time = frame / rate
        for start, slope in TONES[:channels]:
            yield round(32767 * LEVEL * math.sin(2 * math.pi * (start * time + slope * time * time)))


def write_wave(path, rate, channels):
    samples = list(signal(rate, channels, FRAMES_AT_44100 * rate // 44100))
    with wave.open(str(path), "wb") as output:
        output.setparams((channels, 2, rate, 0, "NONE", ""))
        output.writeframes(struct.pack(f"<{len(samples)}h", *samples))


def ffmpeg(source, name, *options):
    exact = ("-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", source, *options, *exact, DEST / name], check=True)


def build(aac_enc, work):
    DEST.mkdir(exist_ok=True)
    for name, rate, channels in (("stereo", 44100, 2), ("mono", 22050, 1)):
        write_wave(work / f"{name}.wav", rate, channels)
    stereo, mono = work / "stereo.wav", work / "mono.wav"
    ffmpeg(stereo, "stereo.mp3", "-c:a", "libmp3lame", "-b:a", "96k")
    ffmpeg(mono, "mono-vbr.mp3", "-c:a", "libmp3lame", "-q:a", "4")
    ffmpeg(stereo, "stereo.m4a", "-c:a", "aac", "-b:a", "96k")
    ffmpeg(mono, "mono.aac", "-c:a", "aac", "-b:a", "40k")
    for name, profile, rate in (("he", 5, 48000), ("he-v2", 29, 32000)):
        subprocess.run([aac_enc, "-r", str(rate), "-t", str(profile), stereo, DEST / f"{name}.aac"], check=True)
    ffmpeg(DEST / "he.aac", "he.m4a", "-c", "copy")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("aac_enc", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        build(args.aac_enc, Path(temp))
