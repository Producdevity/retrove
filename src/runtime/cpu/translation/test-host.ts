import { i32Global } from "./install";
import { stateLayout } from "./layout";
import { translate } from "./translate";

export const Code = 0x1000;
const CodeEnd = Code + 0x100;
export const Helper = Code + 0x60;
const Labels = 0x420000;
const layout = stateLayout(
  0x1000,
  { arena: 0, mask: 0xffffff },
  { base: 0x410000, start: Code, end: CodeEnd },
);
/** The code memory with `words` at its start and `helper` where the snippets call it. */
export function image(words: readonly number[], helper: readonly number[] = []) {
  const memory = new Uint32Array((CodeEnd - Code) / 4);
  memory.set(words);
  memory.set(helper, (Helper - Code) / 4);
  return memory;
}
export function translateImage(
  code: Uint32Array,
  thumb: boolean,
  end: number,
  entries: number[] = [],
) {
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
export function labelled(
  code: Uint32Array,
  thumb: boolean,
  end: number,
  entries?: number[],
): number[] {
  const labels = translateImage(code, thumb, end, entries).functions[0]?.labels ?? [];
  return [...labels].flatMap((label, slot) => (label < 0 ? [] : [2 * slot]));
}
function isEntry(value: unknown): value is (pc: number) => number {
  return typeof value === "function";
}
/** Calls the function with `r0`; returns its r0, or the reason it left early. */
export async function call(
  words: readonly number[],
  thumb: boolean,
  r0: number,
  end = Code + 4 * words.length,
): Promise<number | string> {
  const code = image(words),
    translation = translateImage(code, thumb, end);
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
