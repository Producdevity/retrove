import { floatBits, WORD_BYTES } from "../../ios/abi/scalars";
import { ALError, OpenALError, type Vector3 } from "./constants";
import { isVectorProperty, setInteger, setVector, sourceValue, sourceVector } from "./properties";
import type { ALFunction, OpenALRuntime } from "./runtime";

const Argument = { Source: 0, Parameter: 1, Value: 2, Y: 3, Z: 4 } as const;
const Component = { X: 0, Y: 1, Z: 2 } as const;
const VECTOR_COMPONENTS = 3;
const CONTROLS: readonly (readonly [string, "play" | "pause" | "stop" | "rewind"])[] = [
  ["Play", "play"],
  ["Pause", "pause"],
  ["Stop", "stop"],
  ["Rewind", "rewind"],
];

function requirePointer(pointer: number): number {
  if (!pointer) throw new OpenALError(ALError.InvalidValue);
  return pointer;
}

/** Integer and vector source properties, and the call-many-sources transport functions. */
export function sourceVectorImports(runtime: OpenALRuntime): Record<string, ALFunction> {
  const { host } = runtime;
  const integers = (pointer: number, length: number): number[] => {
    const bytes = host.read(requirePointer(pointer), length * WORD_BYTES),
      view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return Array.from({ length }, (_, index) => view.getInt32(index * WORD_BYTES, true));
  };
  const vector = (values: readonly number[]): Vector3 => [
    values[Component.X] ?? 0,
    values[Component.Y] ?? 0,
    values[Component.Z] ?? 0,
  ];
  const values = (source: number, name: number): readonly number[] =>
    isVectorProperty(name)
      ? sourceVector(runtime.source(source), name)
      : [sourceValue(runtime.source(source), name)];
  const scattered = (args: Parameters<ALFunction>[0], encode: (value: number) => number) => {
    const found = values(args(Argument.Source), args(Argument.Parameter));
    if (found.length !== VECTOR_COMPONENTS) throw new OpenALError(ALError.InvalidEnum);
    for (const index of [Argument.Value, Argument.Y, Argument.Z]) requirePointer(args(index));
    found.forEach((value, index) => host.writeWord(args(Argument.Value + index), encode(value)));
  };
  const written = (args: Parameters<ALFunction>[0], encode: (value: number) => number) => {
    const found = values(args(Argument.Source), args(Argument.Parameter));
    const pointer = requirePointer(args(Argument.Value));
    found.forEach((value, index) => host.writeWord(pointer + index * WORD_BYTES, encode(value)));
  };
  const imports: Record<string, ALFunction> = {
    _alSource3i: (args) =>
      setVector(
        runtime.source(args(Argument.Source)),
        args(Argument.Parameter),
        vector([Argument.Value, Argument.Y, Argument.Z].map((index) => args(index) | 0)),
      ),
    _alSourceiv: (args) => {
      const source = runtime.source(args(Argument.Source)),
        name = args(Argument.Parameter);
      if (isVectorProperty(name))
        setVector(source, name, vector(integers(args(Argument.Value), VECTOR_COMPONENTS)));
      else setInteger(runtime, source, name, integers(args(Argument.Value), 1)[0] ?? 0);
    },
    _alGetSource3f: (args) => scattered(args, floatBits),
    _alGetSource3i: (args) => scattered(args, Math.trunc),
    _alGetSourcefv: (args) => written(args, floatBits),
    _alGetSourceiv: (args) => written(args, Math.trunc),
  };
  for (const [suffix, action] of CONTROLS)
    imports[`_alSource${suffix}v`] = (args) => {
      const count = args(0) | 0;
      if (count < 0) throw new OpenALError(ALError.InvalidValue);
      if (!count) return;
      const names = integers(args(1), count).map((name) => name >>> 0);
      const sources = names.map((name) => runtime.source(name));
      for (const source of sources) source[action]();
    };
  return imports;
}
