/** Stands in for the encoders of WebCodecs: every chunk holds the number of its frame, and nothing comes out before `release`. */
export function fakeEncoder({supported = () => true, held = false} = {}) {
  const made = [];
  const Encoder = class {
    state = 'unconfigured'; frames = []; count = 0;
    static isConfigSupported = async config => ({supported: supported(config), config});
    constructor({output, error}) { this.output = output; this.error = error; made.push(this); }
    configure(config) { this.config = config; this.state = 'configured'; }
    get encodeQueueSize() { return this.frames.length; }
    encode(frame, {keyFrame = true} = {}) { this.frames.push({timestamp: frame.timestamp, key: keyFrame, number: this.count++}); if (!held) queueMicrotask(() => this.release()); }
    release() {
      for (const {timestamp, key, number} of this.frames.splice(0))
        this.output({timestamp, type: key ? 'key' : 'delta', byteLength: 4, copyTo: bytes => bytes.fill(number)}, number ? undefined : {decoderConfig: {description: Uint8Array.of(1, 77, 64, 13, 255, 224, 0), colorSpace: {primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false}}});
    }
    async flush() { this.release(); }
    close() { this.state = 'closed'; }
  };
  return {Encoder, made};
}
export const openFrames = {count: 0};
export class FakeFrame {
  constructor(source, init) { openFrames.count++; this.source = source; Object.assign(this, init); }
  close() { openFrames.count--; }
}
