import { StreamedSound, type PlayerSound } from "./streamed-sound";
import { StreamedVoice, type StreamPlace } from "./streamed-voice";

export interface PlayerVoice {
  stop(): void;
  volume(value: number): void;
  pan(value: number): void;
}
export interface PlayerOutput {
  readonly time: number;
  readonly ready: boolean;
  play(
    sound: PlayerSound,
    when: number,
    offset: number,
    seconds: number,
    rate: number,
    volume: number,
    pan: number,
    ended: () => void,
  ): PlayerVoice;
}
/** Plays a buffer with one source, which loops by itself. */
function playBuffer(
  context: BaseAudioContext,
  destination: AudioNode,
  buffer: AudioBuffer,
  { when, offset, seconds, rate }: StreamPlace,
  ended: () => void,
): Pick<PlayerVoice, "stop"> {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = seconds > buffer.duration - offset;
  source.playbackRate.value = rate;
  source.connect(destination);
  source.onended = () => {
    source.onended = null;
    source.disconnect();
    ended();
  };
  source.start(when, offset);
  if (Number.isFinite(seconds)) source.stop(when + seconds / rate);
  return {
    stop: () => {
      source.onended = null;
      source.stop();
      source.disconnect();
    },
  };
}

export class WebPlayerOutput implements PlayerOutput {
  constructor(private readonly context: BaseAudioContext) {}
  get time(): number {
    return this.context.currentTime;
  }
  get ready(): boolean {
    return this.context.state !== "closed";
  }
  play(
    sound: PlayerSound,
    when: number,
    offset: number,
    seconds: number,
    rate: number,
    volume: number,
    pan: number,
    ended: () => void,
  ): PlayerVoice {
    const gain = this.context.createGain(),
      panner = this.context.createStereoPanner();
    gain.gain.value = volume;
    panner.pan.value = pan;
    panner.connect(gain);
    gain.connect(this.context.destination);
    const finished = (): void => {
      panner.disconnect();
      gain.disconnect();
    };
    let stopped = false;
    const place = { when, offset, seconds, rate },
      done = (): void => {
        stopped = true;
        finished();
        ended();
      };
    const playing =
      sound instanceof StreamedSound
        ? new StreamedVoice(this.context, panner, sound, place, done)
        : playBuffer(this.context, panner, sound, place, done);
    return {
      stop: () => {
        if (stopped) return;
        stopped = true;
        playing.stop();
        finished();
      },
      volume: (value) => {
        gain.gain.value = value;
      },
      pan: (value) => {
        panner.pan.value = value;
      },
    };
  }
}
