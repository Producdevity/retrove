import { afterEach, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "../own/own-cpu";
import {
  isTranslatedMessage,
  isTranslateMessage,
  translatedReply,
  translateOnWorker,
  TranslationMessage,
  translationRequest,
} from "./worker-translation";

const Code = 0x10000,
  Return = 0x40000,
  Page = 0x1000,
  One = Code + Page;
const MOV_R0_1 = 0xe3a00001,
  MOV_R0_2 = 0xe3a00002,
  RETURN = 0xe12fff1e;
/** r0 = n: returns 3n + 1. */
const Triple = [
  0xe0800080, // add r0, r0, r0, lsl #1
  0xe2800001, // add r0, r0, #1
  0xe12fff1e, // bx lr
];

afterEach(() => {
  vi.unstubAllGlobals();
});
/** Shared guest memory, as execution workers need, without starting any. */
function machine(): OwnCpu {
  vi.stubGlobal("crossOriginIsolated", true);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === "retrove.sharedMemory" ? "on" : null),
  });
  const cpu = new OwnCpu(ExecutionBudget.Blocks);
  cpu.map(Code, 2 * Page, 5);
  cpu.map(Return, Page, 5);
  write(cpu, Code, Triple);
  write(cpu, One, [MOV_R0_1, RETURN]);
  return cpu;
}
function write(cpu: OwnCpu, address: number, words: readonly number[]): void {
  const bytes = new Uint8Array(4 * words.length),
    view = new DataView(bytes.buffer);
  words.forEach((word, k) => view.setUint32(4 * k, word, true));
  cpu.write(address, bytes);
}
/** Plans and translates the code at `pc` as a worker would, leaving it to adopt. */
function translated(cpu: OwnCpu, pc: number) {
  const planned = cpu.planCode(pc);
  if (!planned) throw new Error("Nothing planned");
  const message = translateOnWorker(planned.job, reader(cpu));
  if (!("code" in message)) throw new Error(message.error);
  return { planned, code: message.code };
}
function call(cpu: OwnCpu, pc: number): number {
  cpu.setReg(14, Return);
  expect(cpu.run(pc, { until: Return }).reason).toBe("until");
  return cpu.getReg(0);
}
const reader = (cpu: OwnCpu) => (address: number) => cpu.read32(address);

test("a module compiled from a plan off the main thread runs like the main thread's own", () => {
  const cpu = machine();
  try {
    const planned = cpu.planCode(Code);
    if (!planned) throw new Error("Nothing planned");
    const message = translateOnWorker(planned.job, reader(cpu));
    if (!("code" in message)) throw new Error(message.error);
    expect(cpu.adoptCode(planned, message.code)).toBe(cpu.tier.entry(Code) - 1);
    expect(cpu.translation).toMatchObject({ workerModules: 1, deferredModules: 1 });

    cpu.setReg(0, 5);
    cpu.setReg(14, Return);
    expect(cpu.run(Code, { until: Return }).reason).toBe("until");
    expect(cpu.getReg(0)).toBe(16);
    expect(cpu.translation.materializedModules).toBe(1);
  } finally {
    cpu.close();
  }
});

test("a plan goes stale when the code was installed meanwhile", () => {
  const cpu = machine();
  try {
    const { planned, code } = translated(cpu, Code);
    expect(cpu.tier.translateNow(Code)).toBe(true);
    const entry = cpu.tier.entry(Code);
    expect(cpu.adoptCode(planned, code)).toBeUndefined();
    expect(cpu.tier.entry(Code)).toBe(entry);
  } finally {
    cpu.close();
  }
});

test("a page rewritten or unmapped while a worker translates it is not installed from the old bytes", () => {
  const cpu = machine();
  try {
    const rewritten = translated(cpu, One);
    write(cpu, One, [MOV_R0_2]);
    expect(cpu.adoptCode(rewritten.planned, rewritten.code)).toBeUndefined();
    expect(call(cpu, One)).toBe(2);

    const unmapped = translated(cpu, One + 4);
    cpu.unmap(One, Page);
    expect(cpu.adoptCode(unmapped.planned, unmapped.code)).toBeUndefined();
    expect(cpu.translation.workerModules).toBe(0);
  } finally {
    cpu.close();
  }
});

test("a write to another page leaves a plan current", () => {
  const cpu = machine();
  try {
    expect(cpu.tier.translateNow(Code)).toBe(true);
    const { planned, code } = translated(cpu, One);
    write(cpu, Code, [MOV_R0_2, RETURN]);
    expect(cpu.adoptCode(planned, code)).toBe(cpu.tier.entry(One) - 1);
    expect(call(cpu, One)).toBe(1);
    expect(call(cpu, Code)).toBe(2);
  } finally {
    cpu.close();
  }
});

test("a job that cannot be translated comes back as an error, not a module", () => {
  const cpu = machine();
  try {
    const planned = cpu.planCode(Code);
    if (!planned) throw new Error("Nothing planned");
    const message = translateOnWorker({ ...planned.job, labels: new Map() }, reader(cpu));
    expect(message).toMatchObject({ type: TranslationMessage.Translated });
    expect("error" in message && message.error).toContain("label table");
    expect(isTranslatedMessage(message)).toBe(true);
  } finally {
    cpu.close();
  }
});

test("translation messages are recognised only whole", () => {
  const cpu = machine();
  try {
    const planned = cpu.planCode(Code);
    if (!planned) throw new Error("Nothing planned");
    const translate = { type: TranslationMessage.Translate, job: planned.job };
    expect(isTranslateMessage(translate)).toBe(true);
    expect(isTranslateMessage({ ...translate, job: { ...planned.job, labels: [] } })).toBe(false);
    const translated = translateOnWorker(planned.job, reader(cpu));
    expect(isTranslatedMessage(translated)).toBe(true);
    expect(isTranslatedMessage({ type: TranslationMessage.Translated })).toBe(false);
    expect(
      "code" in translated &&
        isTranslatedMessage({ ...translated, code: { ...translated.code, module: {} } }),
    ).toBe(false);
  } finally {
    cpu.close();
  }
});

test("a malformed translation message is answered as a failure, other messages are left alone", () => {
  const cpu = machine();
  try {
    const planned = cpu.planCode(Code);
    if (!planned) throw new Error("Nothing planned");
    expect(translationRequest({ type: TranslationMessage.Translate, job: planned.job })).toEqual({
      job: planned.job,
    });
    expect(translationRequest({ type: TranslationMessage.Translate, job: 0 })).toEqual({
      job: undefined,
    });
    expect(translationRequest({ type: "run" })).toBeUndefined();
    expect(translatedReply({ type: TranslationMessage.Translated })).toHaveProperty("error");
    expect(translatedReply({ type: "exit" })).toBeUndefined();
  } finally {
    cpu.close();
  }
});
