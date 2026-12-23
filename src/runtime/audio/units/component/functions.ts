import { write32 } from "../../../memory/guest-memory";
import { doubleWide } from "../../../ios/libc/float-words";
import type { GuestArguments } from "../../../ios/objc/host";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { tag } from "../../files/audio-file-format";
import { owned } from "../../toolbox/values";
import { AudioStatus } from "../audio-state";
import { componentFor } from "../components";
import type { AudioComponent } from "../components";
import { listenerFunctions } from "../listeners/functions";
import { scheduleParameters } from "../listeners/values";
import codecNames from "../../codecs/component/codec-names.json";
import components from "./component-names.json";

/** kAudioComponentErr_NotPermitted. */
const NOT_PERMITTED = -66748;
/** kAudio_UnimplementedError: the unit has no such function. */
const UNIMPLEMENTED = -4;
const VERSION = 0x10000;
const SELECTOR_MASK = 0xffff;

const selectorsOf = (host: ToolboxHost, instance: number): readonly number[] => {
  const { units, mixers, codecs } = host.runtime;
  if (units.has(instance)) return [...components.unitSelectors, ...components.outputSelectors];
  if (codecs.has(instance)) return components.codecSelectors;
  return mixers.has(instance) ? components.unitSelectors : [];
};
const names = [...components.names, ...codecNames.formats];
const nameOf = ({ subtype }: AudioComponent): string =>
  names.find(({ id }) => tag(id) === subtype)?.name ?? "";

/** AudioComponent.h and AudioUnit functions beyond those that every game with audio uses. */
export function componentFunctions(host: ToolboxHost): ToolboxFunctions {
  const { cpu, units, mixers } = host.runtime;
  const isUnit = (args: GuestArguments): boolean => units.has(args(0)) || mixers.has(args(0));
  const unprocessed = (args: GuestArguments): number =>
    isUnit(args) ? UNIMPLEMENTED : AudioStatus.Parameter;
  return {
    ...listenerFunctions(host),
    _AudioComponentCopyName: async (args) => {
      const component = componentFor(args(0)),
        output = args(1);
      if (!component || !output) return AudioStatus.Parameter;
      write32(cpu, output, await owned.string(host, nameOf(component)));
      return 0;
    },
    _AudioComponentGetVersion: (args) => {
      if (!componentFor(args(0)) || !args(1)) return AudioStatus.Parameter;
      write32(cpu, args(1), VERSION);
      return 0;
    },
    _AudioComponentInstanceCanDo: (args) =>
      Number(selectorsOf(host, args(0)).includes(args(1) & SELECTOR_MASK)),
    // Only components of other apps have an icon or a last active time, and there are none.
    _AudioComponentGetIcon: () => 0,
    _AudioOutputUnitGetHostIcon: () => 0,
    _AudioComponentGetLastActiveTime: () => doubleWide(0),
    _AudioComponentRegister: () => {
      host.warn("Audio units that a game implements itself are not supported");
      return 0;
    },
    _AudioOutputUnitPublish: (args) => (args(0) ? NOT_PERMITTED : AudioStatus.Parameter),
    _AudioUnitProcess: unprocessed,
    _AudioUnitProcessMultiple: unprocessed,
    _AudioUnitScheduleParameters: (args) =>
      isUnit(args) && args(1) ? scheduleParameters(host, args) : AudioStatus.Parameter,
  };
}
