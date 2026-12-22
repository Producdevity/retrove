import assert from 'node:assert/strict';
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

const u32 = value => [value >>> 24 & 255,value >>> 16 & 255,value >>> 8 & 255,value & 255], u64 = value => [0,0,0,0,...u32(value)], text = value => [...value].map(letter => letter.charCodeAt(0));
/** A packet size as CAF writes it: seven bits to a byte, the last one without the top bit. */
const packetSize = value => value > 127 ? [value >> 7 | 128,value & 127] : [value];
/** A CAF file with a packet table, as Apple's afconvert writes for games. */
export function cafOf(packets, {id, rate, frames, channels, valid, priming, remainder, cookie}) {
  const chunk = (name, body) => [...text(name),...u64(body.length),...body];
  return Uint8Array.from([...text('caff'),0,1,0,0,
    ...chunk('desc',[...new Uint8Array(Float64Array.of(rate).buffer).reverse(),...text(id),...u32(0),...u32(0),...u32(frames),...u32(channels),...u32(0)]),
    ...cookie ? chunk('kuki',cookie) : [],
    ...chunk('pakt',[...u64(packets.length),...u64(valid),...u32(priming),...u32(remainder),...packets.flatMap(packet => packetSize(packet.length))]),
    ...chunk('data',[...u32(0),...packets.flatMap(packet => [...packet])])]);
}
export const CAF = {
  'stereo.mp3':{id:'.mp3',rate:44100,frames:1152,channels:2,valid:40000,priming:576,remainder:896},
  'mono.aac':{id:'aac ',rate:22050,frames:1024,channels:1,valid:20000,priming:1024,remainder:480,cookie:[0x13,0x88]},
};

/** MPEG-4 bytes with `data` put in at `at`, which lies inside the boxes named, outermost first. */
export function insertInto(bytes, boxes, at, data) {
  const file = Buffer.concat([bytes.subarray(0,at),Uint8Array.from(data),bytes.subarray(at)]); let from = file.lastIndexOf('moov') - 4;
  for (const name of boxes) { const start = file.indexOf(name,from) - 4; file.writeUInt32BE(file.readUInt32BE(start) + data.length,start); from = start; }
  return file;
}
/** An MPEG-4 fixture with the gapless comment of iTunes, at the end of its user data and so of the file. */
export const withComment = (bytes, priming, remainder, valid) => {
  const hex = value => value.toString(16).toUpperCase().padStart(8,'0'), comment = text(`....iTunSMPB\0\0\0\0data\0\0\0\0 00000000 ${hex(priming)} ${hex(remainder)} ${hex(valid).padStart(16,'0')} 00000000`);
  return new Uint8Array(insertInto(Buffer.from(bytes),['moov','udta'],bytes.length,[...u32(comment.length + 8),...text('meta'),...comment]));
};
/** An MPEG-4 fixture whose samples lie in two chunks, at the places that `order` makes of the right ones. */
export function inTwoChunks(bytes, order) {
  const file = Buffer.from(bytes), stsc = file.lastIndexOf('stsc'), stsz = file.lastIndexOf('stsz'), first = Math.ceil(file.readUInt32BE(stsz + 12) / 2); assert.equal(file.readUInt32BE(stsc + 8),1);
  file.writeUInt32BE(first,stsc + 16); let size = 0; for (let i = 0; i < first; i++) size += file.readUInt32BE(stsz + 16 + i * 4);
  const stco = file.lastIndexOf('stco'), start = file.readUInt32BE(stco + 12), places = order([start,start + size]);
  file.writeUInt32BE(2,stco + 8); file.writeUInt32BE(places[0],stco + 12);
  return new Uint8Array(insertInto(file,['moov','trak','mdia','minf','stbl','stco'],stco + 16,u32(places[1])));
}
