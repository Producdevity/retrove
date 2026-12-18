import { WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Imports } from "./context-calls";
import { QuartzTable, type TableMemory } from "./quartz-table";
import { storeFloats } from "./struct-store";

/** The float-valued function a CGFunction wraps: the guest's evaluate callback and its limits. */
export interface FunctionObject {
  readonly info: number;
  readonly evaluate: number;
  readonly release: number;
  readonly domain: readonly number[];
  /** The output limits, empty when the guest gave none. */
  readonly range: readonly number[];
  readonly rangeDimension: number;
}
export interface FunctionHost extends TableMemory {
  floats(address: number, count: number): number[];
  write(address: number, bytes: Uint8Array): void;
  callGuest?: ((target: number, args: number[]) => Promise<number>) | undefined;
}
const Create = {
  Info: 0,
  DomainDimension: 1,
  Domain: 2,
  RangeDimension: 3,
  Range: 4,
  Callbacks: 5,
} as const;
/** CGFunctionCallbacks is { unsigned version; evaluate; releaseInfo } in 32-bit words. */
const Callback = { Evaluate: 1, Release: 2 } as const;
const BOUND_PAIR = 2;

const clamp = (value: number, [low = -Infinity, high = Infinity]: readonly number[]): number =>
  Math.min(Math.max(value, low), high);

/** CGFunction objects and the evaluation the shading code samples. */
export function functionImports(host: FunctionHost, readWord: (address: number) => number) {
  const functions = new QuartzTable<FunctionObject>(host, async ({ release, info }) => {
    if (release) await host.callGuest?.(release, [info]);
  });
  /** The outputs for `inputs`, or undefined when the function cannot be called. */
  const evaluate = async (
    pointer: number,
    inputs: readonly number[],
  ): Promise<number[] | undefined> => {
    const fn = functions.get(pointer);
    if (!fn || !host.callGuest) return undefined;
    const input = host.allocate(Math.max(1, inputs.length) * WORD_BYTES),
      output = host.allocate(fn.rangeDimension * WORD_BYTES);
    try {
      if (!input || !output) return undefined;
      storeFloats(
        host,
        input,
        inputs.map((value, index) =>
          clamp(value, fn.domain.slice(index * BOUND_PAIR, (index + 1) * BOUND_PAIR)),
        ),
      );
      await host.callGuest(fn.evaluate, [fn.info, input, output]);
      return host
        .floats(output, fn.rangeDimension)
        .map((value, index) =>
          fn.range.length ? clamp(value, fn.range.slice(index * BOUND_PAIR)) : value,
        );
    } finally {
      host.free(input);
      host.free(output);
    }
  };
  const imports: Imports = {
    _CGFunctionCreate: (a: GuestArguments) => {
      const domainDimension = a(Create.DomainDimension),
        rangeDimension = a(Create.RangeDimension),
        callbacks = a(Create.Callbacks);
      if (!callbacks || !a(Create.Domain) || !domainDimension || !rangeDimension) return 0;
      const callback = readWord(callbacks + Callback.Evaluate * WORD_BYTES);
      if (!callback) return 0;
      return functions.add({
        info: a(Create.Info),
        evaluate: callback,
        release: readWord(callbacks + Callback.Release * WORD_BYTES),
        domain: host.floats(a(Create.Domain), domainDimension * BOUND_PAIR),
        range: a(Create.Range) ? host.floats(a(Create.Range), rangeDimension * BOUND_PAIR) : [],
        rangeDimension,
      });
    },
    _CGFunctionRetain: (a: GuestArguments) => (a(0) ? functions.retain(a(0)) : 0),
    _CGFunctionRelease: (a: GuestArguments) => functions.release(a(0)),
  };
  return { imports, functions, evaluate };
}
