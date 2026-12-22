import {readFile} from 'node:fs/promises';
import {adtsFrame, mpegFrame} from '../src/runtime/audio/files/stream/frames.ts';
import {xingFrame} from '../src/runtime/audio/files/stream/xing.ts';
import {id3Bytes} from '../src/runtime/audio/files/stream/stream-header.ts';

/** The signal tests/audio-fixture.py compressed: a rising sweep on the left, a falling one on the right. */
const TONES = [[200,900],[1500,-500]], LEVEL = 0.5;
export const sweep = (frame, channel, rate) => {
  const time = frame / rate, [start, slope] = TONES[channel];
  return LEVEL * Math.sin(2 * Math.PI * (start * time + slope * time * time));
};
export const fixture = async name => new Uint8Array(await readFile(new URL(`./fixtures/audio/${name}`, import.meta.url)));

/** Root mean square difference between interleaved `samples` and the signal from frame `first`. */
export function difference(samples, {rate, channels, first = 0, from = 0, to = samples.length / channels}) {
  let sum = 0;
  for (let frame = from; frame < to; frame++)
    for (let channel = 0; channel < channels; channel++)
      sum += (samples[frame * channels + channel] - sweep(first + frame, channel, rate)) ** 2;
  return Math.sqrt(sum / ((to - from) * channels));
}

/** The packets of an MP3 or ADTS fixture, without the MP3 frame that only holds the encoder's notes. */
export async function packetsOf(name, headers = false) {
  const bytes = await fixture(name), mp3 = name.endsWith('.mp3'), parse = mp3 ? mpegFrame : adtsFrame, packets = [];
  for (let at = mp3 ? id3Bytes(bytes) : 0, frame; (frame = parse(bytes,at)); at += frame.bytes)
    if (!mp3 || !xingFrame(bytes,at,frame)) packets.push(bytes.slice(headers ? at : at + frame.headerBytes,at + frame.bytes));
  return packets;
}
