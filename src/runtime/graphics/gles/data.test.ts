import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { sourceBytes, uploadBuffer, uploadBytes, wordReader } from "./data";

const AT = 0x1100;

test("uploads read guest memory in place; copies keep what they read", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    cpu.map(0x1000, 0x1000, 3);
    cpu.write(AT, Uint8Array.of(0, 0, 128, 63, 0, 0, 0, 64, 9));
    const kept = sourceBytes(cpu, AT, 4),
      upload = uploadBytes(cpu, AT, 4);
    expect([...upload]).toEqual([0, 0, 128, 63]);
    expect([...uploadBuffer(cpu, AT, 8, Float32Array)]).toEqual([1, 2]);
    cpu.write(AT + 1, cpu.read(AT, 8));
    expect([...uploadBuffer(cpu, AT + 1, 8, Float32Array)]).toEqual([1, 2]);
    expect([...kept]).toEqual([0, 0, 128, 63]);
    expect(() => uploadBytes(cpu, AT, -1)).toThrow("Invalid GLES buffer length");
    expect(() => uploadBytes(cpu, 0x1ffe, 4)).toThrow("unmapped");
  } finally {
    cpu.close();
  }
});

test("a word reader gives each length its own array and reads long ones whole", async () => {
  const cpu = await createCPU({ cpu: "own", translation: true });
  try {
    cpu.map(0x1000, 0x1000, 3);
    const read = wordReader(cpu, Int32Array),
      values = Int32Array.from({ length: 80 }, (_, index) => index - 40);
    cpu.write(AT, new Uint8Array(values.buffer));
    expect([...read(AT, 0)]).toEqual([]);
    expect([...read(AT, 4)]).toEqual([...values.subarray(0, 4)]);
    expect([...read(AT + 4, 4)]).toEqual([...values.subarray(1, 5)]);
    expect([...read(AT, 80)]).toEqual([...values]);
    expect(() => read(AT, -1)).toThrow("Invalid GLES buffer length");
  } finally {
    cpu.close();
  }
});
