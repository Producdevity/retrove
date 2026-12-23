import { expect, test } from "vite-plus/test";
import { fill, move, peek, readCStringBytes, readString, write32 } from "../../memory/guest-memory";
import { createCPU } from "../cpu";

const PAGE = 0x1000;
const words = (...values: number[]) => new Uint8Array(Uint32Array.from(values).buffer);

test("words, fills and moves change guest memory across pages", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    cpu.map(PAGE, 2 * PAGE, 3);
    const edge = 2 * PAGE - 2;
    write32(cpu, edge, 0x04030201);
    expect([...cpu.read(edge, 4)]).toEqual([1, 2, 3, 4]);
    move(cpu, edge + 2, edge, 4);
    expect([...cpu.read(edge, 6)]).toEqual([1, 2, 1, 2, 3, 4]);
    fill(cpu, edge, 7, 4);
    expect([...peek(cpu, edge, 6)]).toEqual([7, 7, 7, 7, 3, 4]);
  } finally {
    cpu.close();
  }
});

test("a write that reaches an unmapped page fails and changes nothing", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    cpu.map(PAGE, PAGE, 3);
    const last = 2 * PAGE - 2;
    expect(() => write32(cpu, last, 0xffffffff)).toThrow("Invalid memory write (unmapped)");
    expect(() => fill(cpu, last, 1, 4)).toThrow("Invalid memory write (unmapped)");
    expect(() => move(cpu, last, PAGE, 4)).toThrow("Invalid memory write (unmapped)");
    expect(() => move(cpu, PAGE, last, 4)).toThrow("Invalid memory read (unmapped)");
    expect([...cpu.read(last, 2)]).toEqual([0, 0]);
  } finally {
    cpu.close();
  }
});

test("empty reads and writes touch no page, so any address will do", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    cpu.map(PAGE, PAGE, 3);
    for (const address of [0, 6, 2 * PAGE - 1, 2 * PAGE + 6, 0xffffffff]) {
      expect(cpu.read(address, 0)).toEqual(new Uint8Array(0));
      expect(peek(cpu, address, 0)).toEqual(new Uint8Array(0));
      cpu.write(address, new Uint8Array(0));
      fill(cpu, address, 1, 0);
      move(cpu, address, PAGE, 0);
      move(cpu, PAGE, address, 0);
    }
    expect(() => cpu.read(6, 1)).toThrow("Invalid memory read (unmapped)");
  } finally {
    cpu.close();
  }
});

test("a string may end at the last mapped byte and must end within the limit", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    cpu.map(PAGE, 2 * PAGE, 3);
    const text = "x".repeat(PAGE) + "end",
      start = 3 * PAGE - text.length - 1;
    cpu.write(start, new TextEncoder().encode(text + "\0"));
    expect(readString(cpu, start)).toBe(text);
    const bytes = readCStringBytes(cpu, start);
    cpu.write(start, Uint8Array.of(0));
    expect(bytes.length).toBe(text.length);
    expect(bytes[0]).toBe("x".charCodeAt(0));
    expect(() => readCStringBytes(cpu, start + 1, 8)).toThrow("Unterminated guest string");
    cpu.write(3 * PAGE - 1, Uint8Array.of(1));
    expect(() => readString(cpu, 3 * PAGE - 1)).toThrow("Invalid memory read (unmapped)");
  } finally {
    cpu.close();
  }
});

test("code changed in place runs as changed", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    const target = PAGE,
      spare = 0x100,
      until = PAGE + 0xf00,
      run = () => {
        cpu.setReg(14, until);
        cpu.run(target, { until });
        return cpu.getReg(0);
      };
    cpu.map(PAGE, PAGE);
    // mov r0, #1; bx lr
    cpu.write(target, words(0xe3a00001, 0xe12fff1e));
    cpu.write(target + spare, words(0xe3a00003));
    expect(run()).toBe(1);
    write32(cpu, target, 0xe3a00002);
    expect(run()).toBe(2);
    move(cpu, target, target + spare, 4);
    expect(run()).toBe(3);
  } finally {
    cpu.close();
  }
});
