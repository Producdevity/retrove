import type { GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { argumentReader, shortFrom, Vectors } from "./vectors";

type Functions = Record<string, (args: GuestArguments) => void>;
type Operation = (first: number, second: number, third: number) => number;
/** What a function takes for an operand: a vector and its stride, or a pointer to one value. */
type Operand = "vector" | "scalar";

const HALF = 0.5;
const DECIBELS = { Power: 10, Amplitude: 20 } as const;
const PAIR = ["vector", "vector"] as const;
const SCALED = ["vector", "scalar"] as const;
const TRIPLE = ["vector", "vector", "vector"] as const;

/** Element by element: the operands in the order of the arguments, then the result and the count. */
const ELEMENTWISE: Readonly<Record<string, readonly [readonly Operand[], Operation]>> = {
  vadd: [PAIR, (a, b) => a + b],
  // vDSP_vsub and vDSP_vdiv take the subtrahend and the divisor first.
  vsub: [PAIR, (b, a) => a - b],
  vmul: [PAIR, (a, b) => a * b],
  vdiv: [PAIR, (b, a) => a / b],
  vmax: [PAIR, (a, b) => Math.max(a, b)],
  vmin: [PAIR, (a, b) => Math.min(a, b)],
  vsadd: [SCALED, (a, b) => a + b],
  vsmul: [SCALED, (a, b) => a * b],
  vsdiv: [SCALED, (a, b) => a / b],
  svdiv: [["scalar", "vector"], (a, b) => a / b],
  vma: [TRIPLE, (a, b, c) => a * b + c],
  vam: [TRIPLE, (a, b, c) => (a + b) * c],
  vsbm: [TRIPLE, (a, b, c) => (a - b) * c],
  vsma: [["vector", "scalar", "vector"], (a, b, c) => a * b + c],
  vsmsa: [["vector", "scalar", "scalar"], (a, b, c) => a * b + c],
  vasm: [["vector", "vector", "scalar"], (a, b, c) => (a + b) * c],
  vsbsm: [["vector", "vector", "scalar"], (a, b, c) => (a - b) * c],
  vclip: [["vector", "scalar", "scalar"], (a, low, high) => Math.max(low, Math.min(high, a))],
  vneg: [["vector"], (a) => -a],
  vabs: [["vector"], (a) => Math.abs(a)],
  vnabs: [["vector"], (a) => -Math.abs(a)],
  vsq: [["vector"], (a) => a * a],
  vssq: [["vector"], (a) => a * Math.abs(a)],
  vfill: [["scalar"], (a) => a],
  vclr: [[], () => 0],
};
const sum = (values: Float64Array, of: (value: number) => number) =>
  values.reduce((total, value) => total + of(value), 0);
const mean = (values: Float64Array, of: (value: number) => number) =>
  sum(values, of) / values.length;
const highest = (values: Float64Array, of: (value: number) => number, floor: number) =>
  values.reduce((best, value) => Math.max(best, of(value)), floor);
const same = (value: number) => value;
const square = (value: number) => value * value;

/** One value from a whole vector. */
const REDUCTIONS: Readonly<Record<string, (values: Float64Array) => number>> = {
  maxv: (values) => highest(values, same, -Infinity),
  minv: (values) => -highest(values, (value) => -value, -Infinity),
  maxmgv: (values) => highest(values, Math.abs, 0),
  minmgv: (values) => -highest(values, (value) => -Math.abs(value), -Infinity),
  meanv: (values) => mean(values, same),
  meamgv: (values) => mean(values, Math.abs),
  measqv: (values) => mean(values, square),
  rmsqv: (values) => Math.sqrt(mean(values, square)),
  sve: (values) => sum(values, same),
  svemg: (values) => sum(values, Math.abs),
  svesq: (values) => sum(values, square),
};

function elementwise(vectors: Vectors, operands: readonly Operand[], operation: Operation) {
  return (args: GuestArguments): void => {
    const read = argumentReader(args),
      sources = operands.map((kind) =>
        kind === "vector" ? read.vector() : { address: read.word(), stride: 0 },
      ),
      result = read.vector(),
      count = read.word();
    const [a, b, c] = sources.map((source) => vectors.gather(source, count));
    const values = new Float32Array(count);
    for (let i = 0; i < count; i++) values[i] = operation(a?.[i] ?? 0, b?.[i] ?? 0, c?.[i] ?? 0);
    vectors.scatter(result, values);
  };
}
/** Between floats and 16-bit samples; vDSP_vfix16 cuts the fraction off and vDSP_vfixr16 rounds. */
function sampleConversions(vectors: Vectors): Functions {
  const toShorts =
    (round: (value: number) => number) =>
    (args: GuestArguments): void => {
      const read = argumentReader(args),
        from = read.vector(),
        to = read.vector();
      const values = vectors.gather(from, read.word());
      vectors.scatter(
        to,
        Int16Array.from(values, (value) => shortFrom(round(value))),
      );
    };
  return {
    _vDSP_vflt16: (args) => {
      const read = argumentReader(args),
        from = read.vector(),
        to = read.vector();
      vectors.scatter(to, Float32Array.from(vectors.gather(from, read.word(), Int16Array)));
    },
    _vDSP_vfix16: toShorts(same),
    _vDSP_vfixr16: toShorts(nearestEven),
  };
}
function nearestEven(value: number): number {
  const down = Math.floor(value),
    past = value - down;
  if (past !== HALF) return Math.round(value);
  return down & 1 ? down + 1 : down;
}
/** vDSP's single-precision vector arithmetic. */
export function vdspFunctions(memory: GuestMemory): Functions {
  const vectors = new Vectors(memory),
    functions: Functions = sampleConversions(vectors);
  for (const [name, [operands, operation]] of Object.entries(ELEMENTWISE))
    functions[`_vDSP_${name}`] = elementwise(vectors, operands, operation);
  for (const [name, reduce] of Object.entries(REDUCTIONS))
    functions[`_vDSP_${name}`] = (args) => {
      const read = argumentReader(args),
        from = read.vector(),
        result = read.word();
      vectors.store(result, reduce(vectors.gather(from, read.word())));
    };
  functions["_vDSP_dotpr"] = (args) => {
    const read = argumentReader(args),
      left = read.vector(),
      right = read.vector(),
      result = read.word(),
      count = read.word(),
      other = vectors.gather(right, count);
    const products = vectors.gather(left, count).map((value, i) => value * (other[i] ?? 0));
    vectors.store(result, sum(products, same));
  };
  functions["_vDSP_vramp"] = (args) => {
    const read = argumentReader(args),
      scalar = () => vectors.gather({ address: read.word(), stride: 0 }, 1)[0] ?? 0,
      start = scalar(),
      step = scalar(),
      result = read.vector();
    vectors.scatter(
      result,
      new Float32Array(read.word()).map((_, i) => start + i * step),
    );
  };
  functions["_vDSP_vdbcon"] = (args) => {
    const read = argumentReader(args),
      from = read.vector(),
      zero = vectors.gather({ address: read.word(), stride: 0 }, 1)[0] ?? 0,
      to = read.vector(),
      values = vectors.gather(from, read.word()),
      factor = read.word() ? DECIBELS.Amplitude : DECIBELS.Power;
    vectors.scatter(
      to,
      Float32Array.from(values, (value) => factor * Math.log10(value / zero)),
    );
  };
  return functions;
}
