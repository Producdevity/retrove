import { doubleBits, doubleFromBits, floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { HostResult } from "../objc/host";
import { replyLater, delegateAccessors } from "../services/host";
import type { ServiceHost } from "../services/host";
import { AudioStatus } from "../../audio/units/audio-state";
import type { SessionControl } from "../../audio/units/session-control";
import {
  CATEGORY_NAMES,
  HARDWARE_OUTPUT_CHANNELS,
  MODE_NAMES,
} from "../../audio/units/session-model";
import { installAudioRoute } from "./audio-route";

const CLASS = "AVAudioSession";
const ERROR_DOMAIN = "NSOSStatusErrorDomain";
const OVERRIDE_NONE = 0;
const OVERRIDE_SPEAKER = 0x73706b72;
const NO_INPUT_CHANNELS = 0;
const MAXIMUM_VOLUME = 1;

type Action = (args: (index: number) => number) => HostResult | Promise<HostResult>;
const nameOf = (names: ReadonlyMap<number, string>, value: number) => names.get(value) ?? "";
const valueOf = (names: ReadonlyMap<number, string>, name: string) =>
  [...names].find(([, text]) => text === name)?.[0];

/** AVAudioSession over the session AudioSession also uses; an app has one audio session. */
export function installAudioSession(
  host: ServiceHost,
  control: () => SessionControl,
  constant: (text: string) => number,
): () => number {
  const classPointer = host.hostClass(CLASS, "NSObject");
  const route = installAudioRoute(host, constant);
  let shared = 0;
  const instance = () => (shared ||= host.alloc(classPointer));
  const fail = (pointer: number, status: number): number => {
    if (pointer) host.write(pointer, host.error(status | 0, ERROR_DOMAIN));
    return 0;
  };
  const outcome = (status: number, pointer: number): number =>
    status === 0 ? 1 : fail(pointer, status);
  const method = (selector: string, action: Action) =>
    host.method(CLASS, false, selector, (_, args) => action(args));
  host.method(CLASS, true, "sharedInstance", instance);
  const activation = (selector: string, errorAt: number) =>
    method(selector, (args) => outcome(control().setActive(!!args(0)), args(errorAt)));
  activation("setActive:error:", Argument.Second);
  activation("setActive:withOptions:error:", Argument.Third);
  activation("setActive:withFlags:error:", Argument.Third);
  const category = (selector: string, errorAt: number, withOptions: boolean) =>
    method(selector, (args) => {
      const value = args(Argument.First)
        ? valueOf(CATEGORY_NAMES, host.text(args(Argument.First)))
        : undefined;
      if (value === undefined) return fail(args(errorAt), AudioStatus.Parameter);
      return outcome(
        control().setCategory(value, withOptions ? args(Argument.Second) : 0),
        args(errorAt),
      );
    });
  category("setCategory:error:", Argument.Second, false);
  category("setCategory:withOptions:error:", Argument.Third, true);
  method("category", () => constant(nameOf(CATEGORY_NAMES, control().state.category)));
  method("categoryOptions", () => control().state.options);
  method("setMode:error:", (args) => {
    const mode = args(Argument.First)
      ? valueOf(MODE_NAMES, host.text(args(Argument.First)))
      : undefined;
    if (mode === undefined) return fail(args(Argument.Second), AudioStatus.Parameter);
    return outcome(control().setMode(mode), args(Argument.Second));
  });
  method("mode", () => constant(nameOf(MODE_NAMES, control().state.mode)));
  installPreferences(method, control, outcome);
  installHardware(method, control);
  installRouting(method, fail, route.route, host);
  method("requestRecordPermission:", async (args) => {
    await replyLater(host, args(Argument.First), () => [0]);
  });
  delegateAccessors(host, CLASS, new Map());
  return () => instance();
}

type Method = (selector: string, action: Action) => void;

function installPreferences(
  method: Method,
  control: () => SessionControl,
  outcome: (status: number, pointer: number) => number,
): void {
  for (const name of ["SampleRate", "HardwareSampleRate"])
    method(`setPreferred${name}:error:`, (args) =>
      outcome(
        control().setPreferredRate(doubleFromBits(args(Argument.First), args(Argument.Second))),
        args(Argument.Third),
      ),
    );
  method("setPreferredIOBufferDuration:error:", (args) =>
    outcome(
      control().setPreferredDuration(doubleFromBits(args(Argument.First), args(Argument.Second))),
      args(Argument.Third),
    ),
  );
  for (const name of ["preferredSampleRate", "preferredHardwareSampleRate"])
    method(name, () => doubleBits(control().state.rate));
  for (const name of ["preferredIOBufferDuration", "IOBufferDuration"])
    method(name, () => doubleBits(control().state.duration));
}

function installHardware(method: Method, control: () => SessionControl): void {
  for (const name of ["sampleRate", "currentHardwareSampleRate"])
    method(name, () => doubleBits(control().hardware().rate));
  method("outputLatency", () => doubleBits(control().hardware().latency));
  method("inputLatency", () => doubleBits(0));
  method("outputVolume", () => floatBits(MAXIMUM_VOLUME));
  method("inputGain", () => floatBits(0));
  for (const name of [
    "outputNumberOfChannels",
    "currentHardwareOutputNumberOfChannels",
    "maximumOutputNumberOfChannels",
    "preferredOutputNumberOfChannels",
  ])
    method(name, () => HARDWARE_OUTPUT_CHANNELS);
  for (const name of [
    "inputNumberOfChannels",
    "currentHardwareInputNumberOfChannels",
    "maximumInputNumberOfChannels",
    "preferredInputNumberOfChannels",
    "isInputAvailable",
    "inputIsAvailable",
    "isInputGainSettable",
    "isOtherAudioPlaying",
    "secondaryAudioShouldBeSilencedHint",
  ])
    method(name, () => NO_INPUT_CHANNELS);
}

function installRouting(
  method: Method,
  fail: (pointer: number, status: number) => number,
  route: () => Promise<number>,
  host: Pick<ServiceHost, "array">,
): void {
  method("currentRoute", () => route());
  method("availableInputs", () => host.array([]));
  for (const name of [
    "preferredInput",
    "inputDataSources",
    "outputDataSources",
    "inputDataSource",
    "outputDataSource",
  ])
    method(name, () => 0);
  method("overrideOutputAudioPort:error:", (args) =>
    args(Argument.First) === OVERRIDE_NONE || args(Argument.First) === OVERRIDE_SPEAKER
      ? 1
      : fail(args(Argument.Second), AudioStatus.Parameter),
  );
  method("setPreferredOutputNumberOfChannels:error:", (args) =>
    args(Argument.First) > 0 && args(Argument.First) <= HARDWARE_OUTPUT_CHANNELS
      ? 1
      : fail(args(Argument.Second), AudioStatus.Parameter),
  );
  method("setPreferredInputNumberOfChannels:error:", (args) =>
    args(Argument.First) === NO_INPUT_CHANNELS
      ? 1
      : fail(args(Argument.Second), AudioStatus.Parameter),
  );
  method("setPreferredInput:error:", (args) =>
    args(Argument.First) ? fail(args(Argument.Second), AudioStatus.Parameter) : 1,
  );
  for (const name of ["setInputDataSource", "setOutputDataSource"])
    method(`${name}:error:`, (args) => fail(args(Argument.Second), AudioStatus.Parameter));
  method("setInputGain:error:", (args) => fail(args(Argument.Second), AudioStatus.Parameter));
}
