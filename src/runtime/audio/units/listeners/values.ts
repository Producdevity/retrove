import type { GuestArguments } from "../../../ios/objc/host";
import { f32, f64, floatWord } from "../../../ios/libc/float-words";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { parameterRange, readTarget } from "./parameters";
import type { Range } from "./parameters";

const Format = { Value: 0, Parameter: 2, Output: 3, Digits: 4 } as const;
const WORD_BYTES = 4;
const MAX_DECIMALS = 20;

/** `value` with `digits` significant digits at the size of the parameter's range. */
function formatValue(value: number, digits: number, range: Range): string {
  const size = Math.max(Math.abs(range.minimum), Math.abs(range.maximum)),
    whole = size > 0 ? Math.max(0, Math.floor(Math.log10(size)) + 1) : 0;
  return value.toFixed(Math.min(MAX_DECIMALS, Math.max(0, digits - whole)));
}

/** Parameter values as text and as positions of a control between 0 and 1. */
export function parameterValues(host: ToolboxHost): ToolboxFunctions {
  const { cpu } = host.runtime;
  // Every parameter of these mixers has a linear scale.
  const convert = (args: GuestArguments, map: (value: number, range: Range) => number): number => {
    const value = f32(args, 0),
      range = args(1) ? parameterRange(host, readTarget(cpu, args(1))) : undefined;
    return floatWord(range ? map(value, range) : value);
  };
  return {
    _AUParameterValueFromLinear: (args) =>
      convert(args, (value, { minimum, maximum }) => minimum + value * (maximum - minimum)),
    _AUParameterValueToLinear: (args) =>
      convert(args, (value, { minimum, maximum }) => (value - minimum) / (maximum - minimum)),
    _AUParameterFormatValue: (args) => {
      const output = args(Format.Output),
        range = args(Format.Parameter)
          ? parameterRange(host, readTarget(cpu, args(Format.Parameter)))
          : undefined;
      if (!output) return 0;
      const text = formatValue(
        f64(args, Format.Value),
        args(Format.Digits),
        range ?? { minimum: 0, maximum: 1 },
      );
      cpu.write(output, new TextEncoder().encode(`${text}\0`));
      return output;
    },
  };
}
const Event = { Scope: 0, Element: 1, Parameter: 2, Type: 3, First: 4, Second: 5 } as const;
const EVENT_BYTES = 32;
const RAMP = 2;
const RampValue = { From: 6, To: 7 } as const;
const Schedule = { Unit: 0, Events: 1, Count: 2 } as const;

/** Where a ramp is at the end of the slice that renders next. */
function rampEnd(word: (index: number) => number, frames: number): number {
  const duration = word(Event.Second),
    passed = duration ? Math.min(1, Math.max(0, frames - (word(Event.First) | 0)) / duration) : 1,
    from = f32(word, RampValue.From);
  return from + (f32(word, RampValue.To) - from) * passed;
}

/** AudioUnitScheduleParameters. Mixers glide to a new value over one slice, so events act on slices. */
export async function scheduleParameters(host: ToolboxHost, args: GuestArguments): Promise<number> {
  const { cpu, mixers } = host.runtime,
    [unit, events, count] = [args(Schedule.Unit), args(Schedule.Events), args(Schedule.Count)],
    bytes = cpu.read(events, count * EVENT_BYTES).slice(),
    view = new DataView(bytes.buffer),
    frames = mixers.get(unit)?.maximum ?? 0;
  for (let index = 0; index < count; index++) {
    const word = (at: number) => view.getUint32(index * EVENT_BYTES + at * WORD_BYTES, true),
      value = word(Event.Type) === RAMP ? floatWord(rampEnd(word, frames)) : word(Event.Second);
    const status = await host.call(
      "_AudioUnitSetParameter",
      unit,
      word(Event.Parameter),
      word(Event.Scope),
      word(Event.Element),
      value,
      0,
    );
    if (status) return status;
  }
  return 0;
}
