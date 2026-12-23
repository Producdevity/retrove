const RATE = 44100;

export interface PlayedBuffer {
  readonly channels: Float32Array[];
  readonly when: number;
}
const isAudioContext = (value: unknown): value is AudioContext =>
  typeof value === "object" && value !== null && "createBuffer" in value;

/** An AudioContext whose clock the test moves, and which keeps what was played. */
export function fakeContext() {
  const played: PlayedBuffer[] = [];
  const context = {
    state: "running",
    currentTime: 1,
    sampleRate: RATE,
    destination: {},
    createGain: () => ({ context, gain: { value: 1 }, connect() {}, disconnect() {} }),
    createBuffer: (count: number, frames: number, rate: number) => {
      const channels = Array.from({ length: count }, () => new Float32Array(frames));
      return {
        channels,
        duration: frames / rate,
        getChannelData: (channel: number) => channels[channel],
        copyToChannel: (data: Float32Array, channel: number) => channels[channel]?.set(data),
      };
    },
    createBufferSource: () => {
      const node = {
        buffer: { channels: new Array<Float32Array>() },
        connect() {},
        disconnect() {},
        stop() {},
        start: (when: number) => void played.push({ channels: node.buffer.channels, when }),
      };
      return node;
    },
  };
  if (!isAudioContext(context)) throw new Error("not an audio context");
  const audio: AudioContext = context;
  return { audio, played, advance: (seconds: number) => void (context.currentTime += seconds) };
}
