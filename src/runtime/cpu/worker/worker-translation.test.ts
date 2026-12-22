import { afterEach, expect, test, vi } from "vite-plus/test";
import { ExecutionBudget } from "../execution-budget";
import { OwnCpu } from "../own/own-cpu";
import {
  isTranslatedMessage,
  isTranslateMessage,
  translateOnWorker,
  TranslationMessage,
} from "./worker-translation";

const Code = 0x10000,
  Return = 0x40000,
  Page = 0x1000;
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
  cpu.map(Code, Page, 5);
  cpu.map(Return, Page, 5);
  const bytes = new Uint8Array(4 * Triple.length),
    view = new DataView(bytes.buffer);
  Triple.forEach((word, k) => view.setUint32(4 * k, word, true));
  cpu.write(Code, bytes);
  return cpu;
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

test("a plan goes stale when the code was installed meanwhile, or rewritten", () => {
  const cpu = machine();
  try {
    const installed = cpu.planCode(Code);
    if (!installed) throw new Error("Nothing planned");
    const first = translateOnWorker(installed.job, reader(cpu));
    if (!("code" in first)) throw new Error(first.error);
    expect(cpu.tier.translateNow(Code)).toBe(true);
    const entry = cpu.tier.entry(Code);
    expect(cpu.adoptCode(installed, first.code)).toBeUndefined();
    expect(cpu.tier.entry(Code)).toBe(entry);

    const rewritten = cpu.planCode(Code + 4);
    if (!rewritten) throw new Error("Nothing planned");
    const second = translateOnWorker(rewritten.job, reader(cpu));
    if (!("code" in second)) throw new Error(second.error);
    cpu.tier.invalidate(Code, 4);
    expect(cpu.adoptCode(rewritten, second.code)).toBeUndefined();
    expect(cpu.translation.workerModules).toBe(0);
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
