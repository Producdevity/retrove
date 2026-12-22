import { expect, test } from "vite-plus/test";
import { OwnCpu } from "./own-cpu";
import { Code, Header, image } from "./test-host";

const Return = 0x8000;
/** Runs Thumb code with r0 and r1 = 7 several times, so entries that leave become known; returns r1 of each run. */
function results(halves: readonly number[], r0: number): number[] {
  const words = new Uint32Array(Uint16Array.from(halves.concat(halves.length % 2 ? 0 : [])).buffer),
    cpu = new OwnCpu();
  cpu.map(Header, 0x2000);
  cpu.map(Return, 0x1000);
  cpu.write(Header, image([...words]));
  const runs = [0, 1, 2].map(() => {
    cpu.setReg(0, r0);
    cpu.setReg(1, 7);
    cpu.setReg(14, Return);
    cpu.run(Code | 1, { until: Return });
    return cpu.getReg(1);
  });
  cpu.close();
  return runs;
}
/**
 * cmp r0, #1; beq to the call; it hi; a conditional move to r1; bx lr. The call never returns, so the literal
 * data after it is decoded as code.
 */
const wide = [0x2801, 0xd005, 0xbf88, 0xf241, 0x2134, 0x4770, 0xbf00, 0xbf00, 0xf000, 0xf816];
const narrow = [0x2801, 0xd005, 0xbf88, 0x2155, 0x4770, 0xbf00, 0xbf00, 0xbf00, 0xf000, 0xf816];

test.each([
  ["b into movwhi", [...wide, 0xe7f8], 0x1234],
  ["bl into movwhi", [...wide, 0xf7ff, 0xfff8], 0x1234],
  ["b to movwhi", [...wide, 0xe7f7], 0x1234],
  ["b to movhi", [...narrow, 0xe7f7], 0x55],
])("data that looks like a %s keeps the IT block", (_, code, moved) => {
  expect(results(code, 0)).toEqual([7, 7, 7]);
  expect(results(code, 2)).toEqual([moved, moved, moved]);
});
test("data that looks like an IT instruction does not make the code after it conditional", () => {
  // cmp r0, #0; beq over a call and its data; it hi (data); movs r1, #0x55; bx lr
  expect(results([0x2800, 0xd002, 0xf000, 0xf816, 0xbf88, 0x2155, 0x4770], 0)).toEqual([
    0x55, 0x55, 0x55,
  ]);
});
