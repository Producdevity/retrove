import type { PCM } from "./pcm";
import { DistanceModel, type Vector3 } from "./constants";
import type { ListenerState } from "./listener";
const Z_AXIS = 2;
/** Web Audio has no unclamped variants; its models clamp like OpenAL's clamped ones. */
const PANNER_MODELS = new Map<number, DistanceModelType>([
  [DistanceModel.Inverse, "inverse"],
  [DistanceModel.InverseClamped, "inverse"],
  [DistanceModel.Linear, "linear"],
  [DistanceModel.LinearClamped, "linear"],
  [DistanceModel.Exponent, "exponential"],
  [DistanceModel.ExponentClamped, "exponential"],
]);
export interface VoiceProperties {
  readonly gain: number;
  readonly pitch: number;
  readonly position: Vector3;
  readonly direction: Vector3;
  readonly referenceDistance: number;
  readonly maxDistance: number;
  readonly rolloff: number;
  readonly coneInner: number;
  readonly coneOuter: number;
  readonly coneGain: number;
  readonly distanceModel: number;
}
export interface Voice {
  stop(): void;
  gain(value: number): void;
}
export interface AudioOutput {
  readonly time: number;
  readonly rate: number;
  play(
    pcm: PCM,
    at: number,
    offset: number,
    duration: number,
    properties: VoiceProperties,
    loop?: boolean,
  ): Voice;
  listener?(state: ListenerState): void;
}
export class WebAudioOutput implements AudioOutput {
  private readonly buffers = new WeakMap<PCM, AudioBuffer>();
  private master: GainNode | undefined;
  constructor(private readonly context: BaseAudioContext) {}
  /** All voices pass through one gain node carrying the listener's AL_GAIN. */
  private get destination(): GainNode {
    if (!this.master) {
      this.master = this.context.createGain();
      this.master.connect(this.context.destination);
    }
    return this.master;
  }
  listener(state: ListenerState): void {
    this.destination.gain.value = state.gain;
    const listener = this.context.listener,
      [x, y, z] = state.position,
      [ax, ay, az, ux, uy, uz] = state.orientation;
    listener.positionX.value = x;
    listener.positionY.value = y;
    listener.positionZ.value = z;
    listener.forwardX.value = ax;
    listener.forwardY.value = ay;
    listener.forwardZ.value = az;
    listener.upX.value = ux;
    listener.upY.value = uy;
    listener.upZ.value = uz;
  }
  get time(): number {
    return this.context.currentTime;
  }
  get rate(): number {
    return this.context.sampleRate;
  }
  play(
    pcm: PCM,
    at: number,
    offset: number,
    duration: number,
    properties: VoiceProperties,
    loop = false,
  ): Voice {
    let buffer = this.buffers.get(pcm);
    if (!buffer) {
      buffer = this.context.createBuffer(pcm.channels.length, pcm.frames, pcm.rate);
      pcm.channels.forEach((channel, index) => buffer?.getChannelData(index).set(channel));
      this.buffers.set(pcm, buffer);
    }
    const node = this.context.createBufferSource(),
      gain = this.context.createGain();
    node.buffer = buffer;
    node.playbackRate.value = properties.pitch;
    gain.gain.value = properties.gain;
    let panner: PannerNode | undefined;
    if (pcm.channels.length === 1) {
      panner = this.context.createPanner();
      panner.panningModel = "equalpower";
      panner.distanceModel = PANNER_MODELS.get(properties.distanceModel) ?? "inverse";
      panner.refDistance = properties.referenceDistance;
      panner.maxDistance = properties.maxDistance;
      panner.rolloffFactor =
        properties.distanceModel === DistanceModel.None ? 0 : properties.rolloff;
      panner.coneInnerAngle = properties.coneInner;
      panner.coneOuterAngle = properties.coneOuter;
      panner.coneOuterGain = properties.coneGain;
      panner.positionX.value = properties.position[0];
      panner.positionY.value = properties.position[1];
      panner.positionZ.value = properties.position[Z_AXIS];
      panner.orientationX.value = properties.direction[0];
      panner.orientationY.value = properties.direction[1];
      panner.orientationZ.value = properties.direction[Z_AXIS];
      node.connect(panner);
      panner.connect(gain);
    } else node.connect(gain);
    gain.connect(this.destination);
    let stopped = false;
    const disconnect = (): void => {
      node.onended = null;
      node.disconnect();
      panner?.disconnect();
      gain.disconnect();
    };
    node.onended = disconnect;
    node.loop = loop;
    if (loop) node.start(at, offset);
    else node.start(at, offset, duration);
    return {
      stop: () => {
        if (stopped) return;
        stopped = true;
        node.onended = null;
        node.stop();
        disconnect();
      },
      gain: (value) => {
        gain.gain.value = value;
      },
    };
  }
}
