/** A WAVE file of 16-bit samples that `sample(frame, channel)` gives. */
export function wave(channels, frames, sample, rate = 22050) {
  const bytes = new Uint8Array(44 + frames * channels * 2), d = new DataView(bytes.buffer), name = (at, text) => bytes.set(new TextEncoder().encode(text), at);
  name(0,'RIFF'); d.setUint32(4,bytes.length - 8,true); name(8,'WAVEfmt '); d.setUint32(16,16,true); d.setUint16(20,1,true);
  d.setUint16(22,channels,true); d.setUint32(24,rate,true); d.setUint32(28,rate * channels * 2,true); d.setUint16(32,channels * 2,true); d.setUint16(34,16,true);
  name(36,'data'); d.setUint32(40,frames * channels * 2,true);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels; channel++) d.setInt16(44 + (frame * channels + channel) * 2, sample(frame, channel), true);
  return bytes;
}
