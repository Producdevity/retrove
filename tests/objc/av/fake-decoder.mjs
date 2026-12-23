/** Stands in for WebCodecs: every picture is gray, as bright as its number in decoding order. */
export function fakeDecoder(created = [], shown = {}) {
  return class extends EventTarget {
    state = 'unconfigured'; decodeQueueSize = 0; count = 0; held = [];
    static isConfigSupported = async config => ({supported: config.codec.startsWith('avc1.'), config});
    constructor({output, error}) { super(); this.output = output; this.error = error; created.push(this); }
    configure(config) { this.config = config; this.state = 'configured'; }
    decode(chunk) {
      if (!this.count && chunk.type !== 'key') throw Error('A key frame is required');
      this.held.push(Object.assign(frame(chunk.timestamp, this.count++), shown));
      this.held.sort((left, right) => left.timestamp - right.timestamp);
      if (this.held.length > 2) { const shown = this.held.shift(); queueMicrotask(() => this.output(shown)); }
    }
    async flush() { for (const shown of this.held.splice(0)) this.output(shown); }
    close() { this.state = 'closed'; for (const frame of this.held.splice(0)) frame.close(); }
  };
}
export const openFrames = {count: 0};
const WIDTH = 32, HEIGHT = 16;
function frame(timestamp, number) {
  openFrames.count++;
  return {
    timestamp, format: 'I420', displayWidth: WIDTH, displayHeight: HEIGHT, visibleRect: {width: WIDTH, height: HEIGHT}, colorSpace: {matrix: 'smpte170m', fullRange: false},
    async copyTo(bytes, {layout}) { bytes.fill(100 + number, 0, layout[1].offset); bytes.fill(110, layout[1].offset, layout[2].offset); bytes.fill(140, layout[2].offset); },
    close() { openFrames.count--; },
  };
}
export class FakeChunk { constructor(init) { Object.assign(this, init); } }
