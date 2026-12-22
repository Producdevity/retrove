import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { stateLayout } from "./layout";

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.restoreAllMocks();
});
const layout = stateLayout(0, { arena: 0, mask: 0xffff }, { base: 0, start: 0, end: 0 });
/** The first bytes of vqadd.u8 q0, q0, q1; bx lr as this engine's jobs translate them, and its answer. */
async function translated() {
  const { simdSupported } = await import("./simd-support"),
    { TierJobs } = await import("./tier-jobs"),
    { runJob } = await import("./translation-job");
  const jobs = new TierJobs(
      () => layout,
      () => undefined,
      false,
    ),
    job = jobs.build([{ start: 0, end: 8 }], [], []);
  const code = [0xf3000052, 0xe12fff1e],
    { wasm } = runJob(job, (address) => code[address / 4]).translation;
  return { supported: simdSupported(), simd: job.simd, wasm };
}

test("an engine that compiles SIMD gets modules with it, any other gets modules without", async () => {
  const validate = vi.spyOn(WebAssembly, "validate"),
    vector = await translated();
  expect(vector).toMatchObject({ supported: true, simd: true });
  expect(validate).toHaveBeenCalledTimes(1);
  vi.resetModules();
  validate.mockReturnValue(false);
  const scalar = await translated();
  expect(scalar).toMatchObject({ supported: false, simd: false });
  validate.mockRestore();
  expect(scalar.wasm).not.toEqual(vector.wasm);
  expect([vector, scalar].map(({ wasm }) => WebAssembly.validate(wasm))).toEqual([true, true]);
});
