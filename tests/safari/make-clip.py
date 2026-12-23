"""Makes clip.mp4: colour bars over the number of the picture in binary, and a click each half second."""
import math, struct, subprocess, sys, tempfile
from pathlib import Path

WIDTH, HEIGHT, RATE, SECONDS, BITS = 320, 240, 30, 2, 8
COLOURS = [(235, 16, 16), (16, 200, 16), (16, 16, 235), (235, 235, 235)]
SOUND_RATE = 44100

def picture(number):
    top = b''.join(bytes(COLOURS[x * len(COLOURS) // WIDTH]) for x in range(WIDTH))
    bits = b''.join(bytes([235 if number >> (BITS - 1 - x * BITS // WIDTH) & 1 else 16] * 3) for x in range(WIDTH))
    return top * (HEIGHT // 2) + bits * (HEIGHT // 2)

def sound(frame):
    since = frame % (SOUND_RATE // 2)
    return int(12000 * math.sin(2 * math.pi * 1000 * since / SOUND_RATE)) if frame >= SOUND_RATE // 2 and since < 882 else 0

with tempfile.TemporaryDirectory() as folder:
    video, audio = Path(folder) / 'v.rgb', Path(folder) / 'a.pcm'
    video.write_bytes(b''.join(picture(number) for number in range(RATE * SECONDS)))
    audio.write_bytes(b''.join(struct.pack('<h', sound(frame)) for frame in range(SOUND_RATE * SECONDS)))
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{WIDTH}x{HEIGHT}', '-r', str(RATE), '-i', video,
        '-f', 's16le', '-ar', str(SOUND_RATE), '-ac', '1', '-i', audio,
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        '-c:v', 'libx264', '-crf', '14', '-bf', '2', '-g', '30', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-fflags', '+bitexact', '-map_metadata', '-1', sys.argv[1]], check=True)
