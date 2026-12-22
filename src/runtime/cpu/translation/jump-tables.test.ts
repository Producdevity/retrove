import { describe, expect, test } from "vite-plus/test";
import { i32Global } from "./install";
import { stateLayout } from "./layout";
import { translate } from "./translate";

const Code = 0x1000;
const CodeEnd = Code + 0x100;
const Helper = Code + 0x60;
const Labels = 0x420000;
const layout = stateLayout(
  0x1000,
  { arena: 0, mask: 0xffffff },
  { base: 0x410000, start: Code, end: CodeEnd },
);
/** The code memory with `words` at its start and `helper` where the snippets call it. */
function image(words: readonly number[], helper: readonly number[] = []) {
  const memory = new Uint32Array((CodeEnd - Code) / 4);
  memory.set(words);
  memory.set(helper, (Helper - Code) / 4);
  return memory;
}
function translateImage(code: Uint32Array, thumb: boolean, end: number, entries: number[] = []) {
  return translate({
    functions: [{ start: Code | (thumb ? 1 : 0), end }],
    readWord: (address) => code[(address - Code) / 4],
    isCode: (address) => address >= Code && address < CodeEnd,
    entries,
    stopPC: 1,
    layout,
    labelAddress: () => Labels,
  });
}
/** Offsets in the function that execution can enter at. */
function labelled(code: Uint32Array, thumb: boolean, end: number, entries?: number[]): number[] {
  const labels = translateImage(code, thumb, end, entries).functions[0]?.labels ?? [];
  return [...labels].flatMap((label, slot) => (label < 0 ? [] : [2 * slot]));
}
function isEntry(value: unknown): value is (pc: number) => number {
  return typeof value === "function";
}
/** Calls the function with `r0`; returns its r0, or the reason it left early. */
async function call(
  words: readonly number[],
  thumb: boolean,
  r0: number,
): Promise<number | string> {
  const code = image(words),
    translation = translateImage(code, thumb, Code + 4 * words.length);
  const memory = new WebAssembly.Memory({ initial: 128 }),
    table = new WebAssembly.Table({ element: "anyfunc", initial: 1 });
  const { instance } = await WebAssembly.instantiate(translation.wasm, {
    env: {
      memory,
      table,
      arena: i32Global(0),
      labels: i32Global(0),
      state: i32Global(layout.registers),
      host: () => 0,
    },
  });
  const [entry] = translation.functions,
    view = new DataView(memory.buffer);
  if (!entry) throw new Error("No function");
  new Uint32Array(memory.buffer).set(code, Code / 4);
  new Int32Array(memory.buffer).set(entry.labels, Labels / 4);
  view.setUint32(layout.registers, r0, true);
  view.setUint32(layout.registers + 4 * 14, 0x5000, true);
  view.setInt32(layout.budget, 0x7fffffff, true);
  const fn = instance.exports[entry.exportName];
  if (!isEntry(fn)) throw new Error("Missing export");
  const pc = fn(entry.start);
  return pc === 0x5000 ? view.getUint32(layout.registers, true) : "left for " + pc.toString(16);
}

/**
 * Switches over 0, 1 and 2 that return 10, 11 and 12, and 13 for other values. The comments are the code before the
 * cases; L0 to L3 are the cases and T is the table.
 */
const Switches: readonly (readonly [string, boolean, readonly number[]])[] = [
  // cmp r0,#2; bhi L3; adr r1,T; ldr r0,[r1,r0,lsl #2]; add pc,r1,r0; T: .word L0-T,L1-T,L2-T
  [
    "offsets from the table (add pc)",
    false,
    [
      0xe3500002, 0x8a00000b, 0xe28f1004, 0xe7910100, 0xe081f000, 0x0000000c, 0x00000014,
      0x0000001c, 0xe3a0000a, 0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c, 0xe12fff1e,
      0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // cmp r0,#2; bhi L3; lsl r0,r0,#2; adr r1,T; ldr r0,[r0,r1]; add pc,r0,r1; T: .word L0-T,L1-T,L2-T
  [
    "scaled index first (add pc)",
    false,
    [
      0xe3500002, 0x8a00000c, 0xe1a00100, 0xe28f1004, 0xe7900001, 0xe080f001, 0x0000000c,
      0x00000014, 0x0000001c, 0xe3a0000a, 0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c,
      0xe12fff1e, 0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // cmp r0,#2; ldrls pc,[pc,r0,lsl #2]; b L3; .word L0,L1,L2
  [
    "addresses after the jump (ldrls pc)",
    false,
    [
      0xe3500002, 0x979ff100, 0xea000008, 0x00001018, 0x00001020, 0x00001028, 0xe3a0000a,
      0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c, 0xe12fff1e, 0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // cmp r0,#2; addls pc,pc,r0,lsl #2; b L3; b L0; b L1; b L2
  [
    "branches after the jump (addls pc)",
    false,
    [
      0xe3500002, 0x908ff100, 0xea000008, 0xea000001, 0xea000002, 0xea000003, 0xe3a0000a,
      0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c, 0xe12fff1e, 0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // cmp r0,#2; bhi L3; adr r1,T; ldr r1,[r1,r0,lsl #2]; mov pc,r1; T: .word L0,L1,L2
  [
    "loaded address (mov pc)",
    false,
    [
      0xe3500002, 0x8a00000b, 0xe28f1004, 0xe7911100, 0xe1a0f001, 0x00001020, 0x00001028,
      0x00001030, 0xe3a0000a, 0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c, 0xe12fff1e,
      0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // adr r1,T; cmp r0,#2; bhi L3; mov r2,r0; ldr pc,[r1,r2,lsl #2]; T: .word L0,L1,L2
  [
    "hoisted base (ldr pc)",
    false,
    [
      0xe28f100c, 0xe3500002, 0x8a00000a, 0xe1a02000, 0xe791f102, 0x00001020, 0x00001028,
      0x00001030, 0xe3a0000a, 0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c, 0xe12fff1e,
      0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // ldr r1,P; cmp r0,#2; bhi L3; ldr r0,[r1,r0,lsl #2]; bx r0; P: .word T; T: .word L0,L1,L2
  [
    "address of the table in a literal",
    false,
    [
      0xe59f100c, 0xe3500002, 0x8a00000b, 0xe7910100, 0xe12fff10, 0x00001018, 0x00001024,
      0x0000102c, 0x00001034, 0xe3a0000a, 0xe12fff1e, 0xe3a0000b, 0xe12fff1e, 0xe3a0000c,
      0xe12fff1e, 0xe3a0000d, 0xe12fff1e,
    ],
  ],
  // cmp r0,#2; bhi L3; mov r8,r8; add r0,pc; ldrb r0,[r0,#4]; lsls r0,r0,#1; add pc,r0; T: .byte (L0-T-2)/2,(L1-T-2)/2,(L2-T-2)/2,0
  [
    "byte offsets (Thumb-1 add pc)",
    true,
    [
      0xd80c2802, 0x447846c0, 0x00407900, 0x03014487, 0x200a0005, 0x200b4770, 0x200c4770,
      0x200d4770, 0xbf004770,
    ],
  ],
  // cmp r0,#2; bhi L3; lsls r0,r0,#1; add r0,pc; ldrh r0,[r0,#4]; lsls r0,r0,#1; add pc,r0; T: .short (L0-T-2)/2,(L1-T-2)/2,(L2-T-2)/2,0
  [
    "halfword offsets (Thumb-1 add pc)",
    true,
    [
      0xd80e2802, 0x44780040, 0x00408880, 0x00034487, 0x00070005, 0x200a0000, 0x200b4770,
      0x200c4770, 0x200d4770, 0xbf004770,
    ],
  ],
  // cmp r0,#2; bls 1f; b L3; 1: ldr r2,P; lsls r0,r0,#2; ldr r0,[r2,r0]; mov pc,r0; nop; P: .word T; T: .word L0+1,L1+1,L2+1
  [
    "addresses (Thumb-1 mov pc)",
    true,
    [
      0xd9002802, 0x4a02e012, 0x58100080, 0xbf004687, 0x00001014, 0x00001021, 0x00001025,
      0x00001029, 0x4770200a, 0x4770200b, 0x4770200c, 0x4770200d,
    ],
  ],
  // cmp r0,#2; bhi L3; adr r2,T; ldr.w pc,[r2,r0,lsl #2]; nop; T: .word L0+1,L1+1,L2+1
  [
    "addresses (Thumb-2 ldr pc)",
    true,
    [
      0xd80f2802, 0xf852a201, 0xbf00f020, 0x00001019, 0x0000101d, 0x00001021, 0x4770200a,
      0x4770200b, 0x4770200c, 0x4770200d,
    ],
  ],
  // cmp r0,#2; bhi L3; tbb [pc,r0]; T: .byte (L0-T)/2,(L1-T)/2,(L2-T)/2,0
  [
    "an odd number of bytes (tbb)",
    true,
    [0xd8092802, 0xf000e8df, 0x00060402, 0x4770200a, 0x4770200b, 0x4770200c, 0x4770200d],
  ],
  // cmp r0,#2; bhi L3; tbh [pc,r0,lsl #1]; T: .short (L0-T)/2,(L1-T)/2,(L2-T)/2
  [
    "halfwords (tbh)",
    true,
    [
      0xd80a2802, 0xf010e8df, 0x00050003, 0x200a0007, 0x200b4770, 0x200c4770, 0x200d4770,
      0xbf004770,
    ],
  ],
];
describe("a computed jump finds its cases", () => {
  test.each(Switches)("%s", async (_, thumb, words) => {
    const results = [];
    for (let value = 0; value < 4; value++) results.push(await call(words, thumb, value));
    expect(results).toEqual([10, 11, 12, 13]);
  });
});

/**
 * The helpers of compiler-rt (lib/builtins/arm/switch*.S) and a call to each: `push {r7, lr}; blx helper`, the table
 * and four cases of two instructions.
 */
const HelperCalls: readonly (readonly [string, readonly number[], readonly number[]])[] = [
  [
    "__switchu8",
    [0xf000b580, 0x0303e82e, 0x00090705, 0xbd80200a, 0xbd80200b, 0xbd80200c, 0xbd80200d],
    [0xe55ec001, 0xe150000c, 0x37de0000, 0x27de000c, 0xe08ec080, 0xe12fff1c],
  ],
  [
    "__switch8",
    [0xf000b580, 0x0303e82e, 0x00090705, 0xbd80200a, 0xbd80200b, 0xbd80200c, 0xbd80200d],
    [0xe55ec001, 0xe150000c, 0x319e00d0, 0x219e00dc, 0xe08ec080, 0xe12fff1c],
  ],
  [
    "__switch16",
    [
      0xf000b580, 0x0003e82e, 0x00070005, 0x000b0009, 0xbd80200a, 0xbd80200b, 0xbd80200c,
      0xbd80200d,
    ],
    [
      0xe15ec0b1, 0xe150000c, 0xe08e0080, 0xe08ec08c, 0x31d000f1, 0x21dc00f1, 0xe08ec080,
      0xe12fff1c,
    ],
  ],
  [
    "__switch32",
    [
      0xf000b580, 0x0003e82e, 0x00140000, 0x00180000, 0x001c0000, 0x00200000, 0x200a0000,
      0x200bbd80, 0x200cbd80, 0x200dbd80, 0x0000bd80,
    ],
    [
      0xe51ec001, 0xe150000c, 0xe08e0100, 0xe08ec10c, 0x35900003, 0x259c0003, 0xe08ec000,
      0xe12fff1c,
    ],
  ],
];
describe("a call to a switch helper finds the cases after it", () => {
  test.each(HelperCalls)("%s", (_, words, helper) => {
    const first = casesOf(words);
    expect(labelled(image(words, helper), true, Code + 4 * words.length)).toEqual([
      0,
      ...[0, 4, 8, 12].map((offset) => first + offset),
    ]);
  });
  test("another callee returns after the call", () => {
    const [, words, helper] = HelperCalls[0] ?? ["", [], []];
    const other = [0xe59ec001, ...helper.slice(1)];
    expect(labelled(image(words, other), true, Code + 4 * words.length)).toEqual([0, 6]);
  });
});
/** Offset of the first case, `movs r0, #10`. */
function casesOf(words: readonly number[]): number {
  return 2 * new Uint16Array(new Uint32Array(words).buffer).indexOf(0x200a);
}

describe("code after data", () => {
  // cmp r0, #0; beq L0; bl elsewhere; .short 0xf8df; L0: movs r0, #10; bx lr
  const words = [0xd0022800, 0xfc01f000, 0x200af8df, 0xbf004770];
  test("a branch target decodes from its own start", async () => {
    expect(await call(words, true, 0)).toBe(10);
  });
  test("an entry that ran wins over the instruction it lies in", () => {
    // movw r0, #0x200a; bx lr
    const code = image([0x200af242, 0x4770]);
    expect(labelled(code, true, Code + 6)).toEqual([0]);
    expect(labelled(code, true, Code + 6, [(Code + 2) | 1])).toEqual([0, 2]);
  });
  test("the first instruction wins over a target inside it", () => {
    // b.w into its own second halfword
    expect(labelled(image([0xbffff7ff]), true, Code + 4)).toEqual([0]);
  });
  test("an instruction that ran wins over a target inside it", () => {
    // cmp r0, #0; beq into the next instruction; movw r0, #0x200a; bx lr
    const code = image([0xd0002800, 0x200af242, 0x4770]);
    expect(labelled(code, true, Code + 10)).toEqual([0, 6]);
    expect(labelled(code, true, Code + 10, [(Code + 4) | 1])).toEqual([0, 4]);
  });
});

test.each([
  ["mov lr, pc", 0xe1a0e00f],
  ["add lr, pc, #0", 0xe28fe000],
])("a return address made with %s is an entry", (_, link) => {
  // push {r4, lr}; the link; bx r1; add r0, r0, #1; pop {r4, pc}
  const code = image([0xe92d4010, link, 0xe12fff11, 0xe2800001, 0xe8bd8010]);
  expect(labelled(code, false, Code + 20)).toEqual([0, 12]);
});
test("a Thumb-1 far jump made with BL enters the same function", () => {
  // push {r4, lr}; cmp r0, #0; beq 1f; bl L0; 1: movs r0, #1; pop {r4, pc}; nop; L0: movs r0, #10; pop {r4, pc}
  const code = image([0x2800b510, 0xf000d001, 0x2001f803, 0xbf00bd10, 0xbd10200a]);
  expect(labelled(code, true, Code + 20)).toEqual([0, 10, 16]);
});
