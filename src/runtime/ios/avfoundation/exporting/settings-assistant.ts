import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { structureMethod } from "../../uikit/host";
import { secondsOfTime } from "../../media/core-media-time";
import { isNumeric } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { tag } from "../../../audio/files/audio-file-format";
import type { ReadingContext } from "../reading/context";
import type { Size } from "../frames/geometry";
import { timeArgument } from "../reading/guest-values";
import { Instances, releaseAll, replace } from "../reading/instances";
import { PictureKey, SoundKey } from "../settings/keys";
import { pictureSettings } from "../settings/picture-settings";
import { INVALID_TIME, writeTime } from "../time";
import { FileType } from "../writing/file-types";
import presets from "./presets.json";

const ASSISTANT = "AVOutputSettingsAssistant";
const PREFIX = "AVOutputSettingsPreset";
const SOUND = { rate: 44_100, channels: 2, bitRate: 128_000 } as const;

interface AssistantState {
  readonly preset: string;
  readonly width: number;
  readonly height: number;
  /** Retained format descriptions, or zero. */
  audio: number;
  video: number;
  average: Time;
  shortest: Time;
}
const SIZES: ReadonlyMap<string, Size> = new Map<string, Size>(
  Object.entries(presets).flatMap(([name, preset]) =>
    /^\d/.test(name) && "bounds" in preset
      ? [[`${PREFIX}${name}`, { width: preset.bounds.long, height: preset.bounds.short }] as const]
      : [],
  ),
);

/** AVOutputSettingsAssistant: settings for an AVAssetWriterInput. */
export function installSettingsAssistant({ host, maker }: ReadingContext): void {
  const states = new Instances<AssistantState>(ASSISTANT),
    { foundation } = maker.media.host;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(ASSISTANT, false, selector, implementation);
  host.method(ASSISTANT, true, "availableOutputSettingsPresets", () =>
    host.array([...SIZES.keys()].map((name) => host.constant(name))),
  );
  host.method(ASSISTANT, true, "outputSettingsAssistantWithPreset:", (_, args) => {
    const preset = args(Argument.First) ? host.text(args(Argument.First)) : "",
      size = SIZES.get(preset);
    if (!size) return 0;
    const none = { ...INVALID_TIME, epoch: 0n },
      self = host.alloc(host.classNamed(ASSISTANT));
    states.add(self, { preset, ...size, audio: 0, video: 0, average: none, shortest: none });
    return host.autorelease(self);
  });
  method("audioSettings", () =>
    foundation.property({
      [SoundKey.Format]: tag("aac "),
      [SoundKey.Rate]: SOUND.rate,
      [SoundKey.Channels]: SOUND.channels,
      [SoundKey.BitRate]: SOUND.bitRate,
    }),
  );
  method("videoSettings", (self) => {
    const { width, height, average } = states.get(self),
      frameRate = isNumeric(average) ? 1 / secondsOfTime(average) : undefined,
      { bitRate } = pictureSettings({ width, height }, { frameRate });
    return foundation.property({
      [PictureKey.Codec]: "avc1",
      [PictureKey.Width]: width,
      [PictureKey.Height]: height,
      [PictureKey.Compression]: { [PictureKey.BitRate]: bitRate },
    });
  });
  method("outputFileType", () => host.constant(FileType.QuickTime));
  for (const [name, setter, key] of [
    ["sourceAudioFormat", "setSourceAudioFormat:", "audio"],
    ["sourceVideoFormat", "setSourceVideoFormat:", "video"],
  ] as const) {
    method(name, (self) => states.get(self)[key]);
    method(setter, (self, args) => {
      const state = states.get(self);
      return replace(host, state[key], args(Argument.First), (kept) => (state[key] = kept));
    });
  }
  for (const [name, setter, key] of [
    ["sourceVideoAverageFrameDuration", "setSourceVideoAverageFrameDuration:", "average"],
    ["sourceVideoMinFrameDuration", "setSourceVideoMinFrameDuration:", "shortest"],
  ] as const) {
    host.structure(
      ASSISTANT,
      false,
      name,
      structureMethod((self, _args, destination) =>
        writeTime(host, destination, states.get(self)[key]),
      ),
    );
    method(setter, (self, args) => {
      states.get(self)[key] = timeArgument(args, 0);
    });
  }
  method("dealloc", async (self) => {
    const state = states.take(self);
    if (state) await releaseAll(host, [state.audio, state.video]);
    host.destroy(self);
  });
}
