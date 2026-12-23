const RATE = 44100;

export interface PlayedBuffer {
  readonly channels: Float32Array[];
  readonly when: number;
}
interface PlayedNode {
  onended: (() => void) | null;
  buffer: { channels: Float32Array[] };
  connect(): void;
  disconnect(): void;
  stop(): void;
  start(when: number): void;
}
const isAudioContext = (value: unknown): value is AudioContext =>
  typeof value === "object" && value !== null && "createBuffer" in value;

/** An AudioContext whose clock the test moves, and which keeps what was played. */
export function fakeContext() {
  const played: PlayedBuffer[] = [],
    playing = new Set<PlayedNode>();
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
      const node: PlayedNode = {
        onended: null,
        buffer: { channels: new Array<Float32Array>() },
        connect() {},
        disconnect() {},
        stop: () => void playing.delete(node),
        start: (when: number) => {
          played.push({ channels: node.buffer.channels, when });
          playing.add(node);
        },
      };
      return node;
    },
  };
  if (!isAudioContext(context)) throw new Error("not an audio context");
  const audio: AudioContext = context;
  /** Ends all sounds that play. */
  const finish = (): void => {
    for (const node of [...playing]) {
      playing.delete(node);
      node.onended?.();
    }
  };
  return {
    audio,
    played,
    finish,
    advance: (seconds: number) => void (context.currentTime += seconds),
  };
}
