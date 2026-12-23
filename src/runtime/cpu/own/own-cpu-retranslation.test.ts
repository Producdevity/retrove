import { afterEach, expect, test, vi } from "vite-plus/test";
import { OwnCpu } from "./own-cpu";
import { Code, Header, image } from "./test-host";

const Return = 0x8000;
const Stack = 0x9000;
const { instantiate } = WebAssembly;
afterEach(() => {
  vi.unstubAllGlobals();
});

test("a background batch does not replace a newer translation of its function", async () => {
  // push {r4, lr}; add r0, r0, #1 six times; pop {r4, pc}; the bl after them marks the function's start
  const add = Array.from({ length: 6 }, () => 0xe2800001),
    cpu = new OwnCpu(),
    { tier } = cpu;
  cpu.map(Header, 0x2000);
  cpu.map(Return, 0x2000);
  cpu.write(Header, image([0xe92d4010, ...add, 0xe8bd8010, 0xebfffff6]));
  const enter = (pc: number) => {
    cpu.setReg(0, 0);
    cpu.setReg(13, Stack);
    cpu.setReg(14, Return);
    // An entry inside the function finds what its push would have stored.
    cpu.write(Stack, [0, 0, 0, 0, Return & 0xff, Return >> 8, 0, 0]);
    cpu.run(pc, { until: Return });
    return cpu.getReg(0);
  };
  expect(enter(Code)).toBe(6);
  // Execution workers report an entry first and ask for its code later, so a batch can start in between.
  const compiling = new Promise<void>((started) => {
    vi.stubGlobal("WebAssembly", {
      ...Object.fromEntries(
        Object.getOwnPropertyNames(WebAssembly).map((name) => [
          name,
          Reflect.get(WebAssembly, name),
        ]),
      ),
      instantiate: (bytes: BufferSource, imports: WebAssembly.Imports) => {
        started();
        return instantiate(bytes, imports);
      },
    });
  });
  tier.discoveredEntry(Code + 8);
  await compiling;
  tier.discoveredEntry(Code + 12);
  expect(tier.translateNow(Code + 12)).toBe(true);
  while (!tier.statistics.batches) await new Promise((done) => setTimeout(done, 1));
  const before = tier.statistics.wasmBytes;
  expect([enter(Code + 8), enter(Code + 12)]).toEqual([5, 4]);
  expect(tier.statistics.wasmBytes).toBe(before);
  cpu.close();
});
