import type { AvHost } from "../host";
import { Instances, releaseAll } from "../reading/instances";
import { VolumeCurve } from "../sound/volume";
import type { VolumeRamp } from "../sound/volume";

/** An AVAudioMixInputParameters object. */
export interface MixParameters {
  track: number;
  readonly ramps: VolumeRamp[];
  /** A retained MTAudioProcessingTap, or zero. */
  tap: number;
  /** A retained AVAudioTimePitchAlgorithm, or zero. */
  pitch: number;
}
/** What a mix does to one track. */
export interface TrackMix {
  readonly volume: VolumeCurve;
  readonly tap: number;
}
const UNCHANGED: TrackMix = { volume: new VolumeCurve(), tap: 0 };

/** The AVAudioMix objects of an app and their parameters. */
export class AudioMixes {
  readonly parameters = new Instances<MixParameters>("AVAudioMixInputParameters");
  /** The parameters objects of each mix, retained. */
  readonly mixes = new Instances<{ parameters: number[] }>("AVAudioMix");
  constructor(private readonly host: Pick<AvHost, "retain" | "release">) {}

  track(mix: number, id: number): TrackMix {
    const pointer = this.mixes
      .find(mix)
      ?.parameters.find((entry) => this.parameters.find(entry)?.track === id);
    const parameters = pointer && this.parameters.find(pointer);
    return parameters
      ? { volume: new VolumeCurve(parameters.ramps), tap: parameters.tap }
      : UNCHANGED;
  }
  copyParameters(source: number, target: number): number {
    const { track, ramps, tap, pitch } = this.parameters.get(source);
    return this.parameters.add(target, {
      track,
      ramps: [...ramps],
      tap: tap && this.host.retain(tap),
      pitch: pitch && this.host.retain(pitch),
    });
  }
  async dropParameters(self: number): Promise<void> {
    const state = this.parameters.take(self);
    if (state) await releaseAll(this.host, [state.tap, state.pitch]);
  }
  async setParameters(mix: number, parameters: readonly number[]): Promise<void> {
    const state = this.mixes.get(mix),
      previous = state.parameters;
    state.parameters = parameters.map((entry) => this.host.retain(entry));
    await releaseAll(this.host, previous);
  }
  async dropMix(self: number): Promise<void> {
    await releaseAll(this.host, this.mixes.take(self)?.parameters ?? []);
  }
}
