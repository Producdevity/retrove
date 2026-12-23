const TRIAL_WIDTH = 320;
/** Stands in for the encoders of WebCodecs: every chunk holds the number of its frame. If it is `held`, nothing comes out before `release`; one that is `silent` takes everything and never answers. `made` has all but the encoders that are only tried. */
export function fakeEncoder({supported = () => true, held = false, silent = () => false, unending = false} = {}) {
  const made = [], tried = [];
  const Encoder = class {
    state = 'unconfigured'; frames = []; count = 0;
    static isConfigSupported = async config => ({supported: supported(config), config});
    constructor({output, error}) { this.output = output; this.error = error; }
    configure(config) { this.trial = config.width === TRIAL_WIDTH; (this.trial ? tried : made).push(this); this.config = config; this.state = 'configured'; }
    get encodeQueueSize() { return this.frames.length; }
    encode(frame, {keyFrame = true} = {}) { this.frames.push({timestamp: frame.timestamp, key: keyFrame, number: this.count++}); if (!held || this.trial) queueMicrotask(() => this.release()); }
    release() {
      if (silent(this)) return;
      for (const {timestamp, key, number} of this.frames.splice(0))
        this.output({timestamp, type: key ? 'key' : 'delta', byteLength: 4, copyTo: bytes => bytes.fill(number)}, number ? undefined : {decoderConfig: {description: Uint8Array.of(1, 77, 64, 13, 255, 224, 0), colorSpace: {primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false}}});
    }
    async flush() { this.release(); if (unending || silent(this)) await new Promise(() => {}); }
    close() { this.state = 'closed'; }
  };
  return {Encoder, made, tried};
}
export const openFrames = {count: 0};
export class FakeFrame {
  constructor(source, init) { openFrames.count++; this.source = source; Object.assign(this, init); }
  close() { openFrames.count--; }
}
