import { i32Global } from "./install";
import { stateLayout } from "./layout";
import { translate, type FunctionRange } from "./translate";

const Code = 0x1000;
const CodeSpan = 0x100;
const StateBase = 0x1000;
const LabelBase = 0x420000;
const RegisterCount = 15;
const WordBytes = 4;
const LinkRegister = 14;
const ReturnAddress = 0x5000;
const BudgetWords = 0x7fffffff;
export const layout = stateLayout(
  StateBase,
  { arena: 0, mask: 0xffff },
  { base: 0x410000, start: Code, end: Code + CodeSpan },
);
export const ReturnArm = 0xe12fff1e;
/** `bx lr` and a padding NOP, packed as one word. */
export const ReturnThumb = 0xbf004770;

export type Registers = Readonly<Record<number, number>>;
export interface Outcome {
  readonly registers: readonly number[];
  readonly ge: number;
  readonly q: number;
  readonly pc: number;
}

const isEntry = (value: unknown): value is (pc: number) => number => typeof value === "function";

/** Translates `words` as one function; the runner resets the registers, GE and Q before each call. */
export async function machine(words: readonly number[], thumb: boolean) {
  const bytes = new DataView(new ArrayBuffer(WordBytes * words.length));
  words.forEach((word, k) => bytes.setUint32(WordBytes * k, word, true));
  const range: FunctionRange = {
    start: Code | (thumb ? 1 : 0),
    end: Code + WordBytes * words.length,
  };
  const translation = translate({
    functions: [range],
    readWord: (address) =>
      address >= Code && address + WordBytes <= range.end
        ? bytes.getUint32(address - Code, true)
        : undefined,
    isCode: (address) => address >= Code && address < range.end,
    entries: [],
    stopPC: 1,
    layout,
    labelAddress: () => LabelBase,
  });
  if (translation.statistics.unsupported) throw new Error("Unsupported instruction");
  const memory = new WebAssembly.Memory({ initial: 128 });
  const { instance } = await WebAssembly.instantiate(translation.wasm, {
    env: {
      memory,
      table: new WebAssembly.Table({ element: "anyfunc", initial: 1 }),
      arena: i32Global(0),
      labels: i32Global(0),
      state: i32Global(layout.registers),
      host: () => 0,
    },
  });
  const view = new DataView(memory.buffer);
  const [entry] = translation.functions;
  if (!entry) throw new Error("No function");
  new Uint8Array(memory.buffer).set(new Uint8Array(entry.labels.buffer), entry.labelAddress);
  const exported = instance.exports[entry.exportName];
  if (!isEntry(exported)) throw new Error("Missing export");
  const register = (n: number) => layout.registers + WordBytes * n;
  return (registers: Registers, ge = 0, q = 0): Outcome => {
    for (let n = 0; n < RegisterCount; n++) view.setUint32(register(n), registers[n] ?? 0, true);
    view.setUint32(register(LinkRegister), ReturnAddress, true);
    view.setUint32(layout.ge, ge, true);
    view.setUint32(layout.q, q, true);
    view.setInt32(layout.budget, BudgetWords, true);
    const pc = exported(entry.start) >>> 0;
    return {
      registers: Array.from({ length: RegisterCount }, (_, n) => view.getUint32(register(n), true)),
      ge: view.getUint32(layout.ge, true),
      q: view.getUint32(layout.q, true),
      pc,
    };
  };
}
