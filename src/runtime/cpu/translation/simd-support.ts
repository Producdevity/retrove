import { ElementSize } from "./vector-instruction";
import { Code } from "./wasm-code";
import { module } from "./wasm-module";
import { Type } from "./wasm-opcodes";
import { Signed, Simd } from "./wasm-simd";

const Lanes = 4;

/** A module that uses SIMD, with one of the operations the proposal gained last. */
function probe(): Uint8Array<ArrayBuffer> {
  const code = new Code(0);
  code.i32(0).simd(Simd.I32Splat).i32(0).simd(Simd.I32Splat);
  code.simd(Simd.I16MultiplyHighRound).simd(Signed.addPairs[ElementSize.Half]);
  code.simd(Simd.I32Extract, Lanes - 1);
  return module({ types: [{ params: [], results: [Type.I32] }], functions: [{ type: 0, code }] });
}
let supported: boolean | undefined;
/** Whether this engine compiles WebAssembly SIMD; Safari does from 16.4. */
export const simdSupported = (): boolean => (supported ??= WebAssembly.validate(probe()));
