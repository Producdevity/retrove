import { ALError, OpenALError } from "./constants";
import { bufferInteger } from "./buffers";
import type { ALFunction, OpenALRuntime } from "./runtime";

const Argument = { Buffer: 0, Parameter: 1, Value: 2 } as const;
const SETTERS = ["f", "3f", "fv", "i", "3i", "iv"] as const;
const VECTOR_GETTERS = ["f", "3f", "fv", "3i"] as const;

function requirePointer(pointer: number): void {
  if (!pointer) throw new OpenALError(ALError.InvalidValue);
}

/** OpenAL 1.1 buffers carry no settable properties and no float or vector ones. */
export function bufferPropertyImports(runtime: OpenALRuntime): Record<string, ALFunction> {
  const imports: Record<string, ALFunction> = {};
  for (const suffix of SETTERS)
    imports[`_alBuffer${suffix}`] = (args) => {
      runtime.buffer(args(Argument.Buffer));
      if (suffix.endsWith("v")) requirePointer(args(Argument.Value));
      throw new OpenALError(ALError.InvalidEnum);
    };
  for (const suffix of VECTOR_GETTERS)
    imports[`_alGetBuffer${suffix}`] = (args) => {
      runtime.buffer(args(Argument.Buffer));
      requirePointer(args(Argument.Value));
      throw new OpenALError(ALError.InvalidEnum);
    };
  imports._alGetBufferiv = (args) => {
    const pcm = runtime.buffer(args(Argument.Buffer));
    requirePointer(args(Argument.Value));
    runtime.host.writeWord(args(Argument.Value), bufferInteger(pcm, args(Argument.Parameter)));
  };
  return imports;
}
