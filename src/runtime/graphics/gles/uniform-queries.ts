import { WORD_BYTES } from "../../ios/abi/scalars";
import { words3 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { HandleKind } from "./handles";
import { numericList } from "./extensions";
import { writeNumber } from "./data";

type Lookup = (number: number) => WebGLUniformLocation | undefined;

function components(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (typeof value === "boolean") return [Number(value)];
  const typed = numericList(value);
  if (typed) return typed;
  return Array.isArray(value) ? value.map((entry: unknown) => Number(entry)) : [];
}

/** glGetUniformfv and glGetUniformiv. */
export function installUniformQueries(host: GlesContext, lookup: Lookup): void {
  for (const [suffix, kind] of [
    ["f", "float"],
    ["i", "int"],
  ] as const)
    host.bind(`GetUniform${suffix}v`, (a) => {
      const [handle, number, pointer] = words3(a);
      if (!host.handles.is(handle, HandleKind.Program)) return host.setError(Gles.InvalidValue);
      const program = host.handles.getProgram(handle);
      const location = lookup(number);
      if (!program || !location || !host.gl().getProgramParameter(program, Gles.LinkStatus))
        return host.setError(Gles.InvalidOperation);
      components(host.gl().getUniform(program, location)).forEach((value, index) =>
        writeNumber(
          host.cpu,
          pointer + index * WORD_BYTES,
          kind === "int" ? Math.round(value) : value,
          kind,
        ),
      );
      return undefined;
    });
}
