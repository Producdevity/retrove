import { PdfParser } from "../file/parser";
import { numberValue } from "../file/objects";
import type { PdfFunction } from "./functions";

type Step = (stack: number[]) => void;
const MAX_STEPS = 10_000;
const MAX_NESTING = 32;
const HALF_TURN = 180;
const FULL_TURN = 360;

const unary =
  (compute: (value: number) => number): Step =>
  (stack) =>
    void stack.push(compute(stack.pop() ?? 0));
const binary =
  (compute: (first: number, second: number) => number): Step =>
  (stack) => {
    const second = stack.pop() ?? 0,
      first = stack.pop() ?? 0;
    stack.push(compute(first, second));
  };
const radians = (degrees: number) => (degrees * Math.PI) / HALF_TURN;
const test = (compute: (first: number, second: number) => boolean) =>
  binary((first, second) => Number(compute(first, second)));
const finite = (value: number) => (Number.isFinite(value) ? value : 0);

/** The operators of the calculator language; true and false are 1 and 0. */
const OPERATORS: ReadonlyMap<string, Step> = new Map<string, Step>([
  ["abs", unary(Math.abs)],
  ["neg", unary((value) => -value)],
  ["ceiling", unary(Math.ceil)],
  ["floor", unary(Math.floor)],
  ["round", unary(Math.round)],
  ["truncate", unary(Math.trunc)],
  ["cvi", unary(Math.trunc)],
  ["cvr", unary((value) => value)],
  ["sqrt", unary((value) => Math.sqrt(Math.max(0, value)))],
  ["sin", unary((value) => Math.sin(radians(value)))],
  ["cos", unary((value) => Math.cos(radians(value)))],
  ["ln", unary((value) => finite(Math.log(value)))],
  ["log", unary((value) => finite(Math.log10(value)))],
  ["not", unary((value) => (value === 0 || value === 1 ? 1 - value : ~value))],
  ["add", binary((first, second) => first + second)],
  ["sub", binary((first, second) => first - second)],
  ["mul", binary((first, second) => first * second)],
  ["div", binary((first, second) => finite(first / second))],
  ["idiv", binary((first, second) => finite(Math.trunc(first / second)))],
  ["mod", binary((first, second) => finite(first % second))],
  ["exp", binary((first, second) => finite(first ** second))],
  [
    "atan",
    binary(
      (first, second) =>
        ((Math.atan2(first, second) * HALF_TURN) / Math.PI + FULL_TURN) % FULL_TURN,
    ),
  ],
  ["and", binary((first, second) => first & second)],
  ["or", binary((first, second) => first | second)],
  ["xor", binary((first, second) => first ^ second)],
  ["bitshift", binary((first, second) => (second >= 0 ? first << second : first >> -second))],
  ["eq", test((first, second) => first === second)],
  ["ne", test((first, second) => first !== second)],
  ["gt", test((first, second) => first > second)],
  ["ge", test((first, second) => first >= second)],
  ["lt", test((first, second) => first < second)],
  ["le", test((first, second) => first <= second)],
  ["true", (stack) => void stack.push(1)],
  ["false", (stack) => void stack.push(0)],
  ["pop", (stack) => void stack.pop()],
  ["dup", (stack) => void stack.push(stack.at(-1) ?? 0)],
  [
    "exch",
    (stack) => {
      const second = stack.pop() ?? 0,
        first = stack.pop() ?? 0;
      stack.push(second, first);
    },
  ],
  [
    "copy",
    (stack) => {
      const count = Math.max(0, stack.pop() ?? 0);
      if (count) stack.push(...stack.slice(-count));
    },
  ],
  ["index", (stack) => void stack.push(stack.at(-1 - Math.max(0, stack.pop() ?? 0)) ?? 0)],
  [
    "roll",
    (stack) => {
      const shift = stack.pop() ?? 0,
        count = Math.min(stack.length, Math.max(0, stack.pop() ?? 0));
      if (!count) return;
      const top = stack.splice(-count),
        turn = ((shift % count) + count) % count;
      stack.push(...top.slice(count - turn), ...top.slice(0, count - turn));
    },
  ],
]);

type Program = (Step | Program)[];
/** Reads up to the closing brace; conditionals become steps over the programs before them. */
function readProgram(parser: PdfParser, depth: number): Program | undefined {
  const program: Program = [];
  for (let token = parser.next(); token; token = parser.next()) {
    const value = token.kind === "operator" ? undefined : numberValue(token);
    if (value !== undefined) program.push((stack) => void stack.push(value));
    else if (token.kind === "boolean") {
      const flag = Number(token.value);
      program.push((stack) => void stack.push(flag));
    } else if (token.kind !== "operator") return undefined;
    else if (token.value === "}") return program;
    else if (token.value === "{") {
      const inner = depth < MAX_NESTING ? readProgram(parser, depth + 1) : undefined;
      if (!inner) return undefined;
      program.push(inner);
    } else if (token.value === "if" || token.value === "ifelse") {
      const otherwise = token.value === "ifelse" ? program.pop() : [],
        then = program.pop();
      if (!Array.isArray(then) || !Array.isArray(otherwise)) return undefined;
      program.push((stack) => run(stack.pop() ? then : otherwise, stack));
    } else {
      const step = OPERATORS.get(token.value);
      if (!step) return undefined;
      program.push(step);
    }
  }
  return undefined;
}
function run(program: Program, stack: number[]): void {
  for (const step of program) {
    if (stack.length > MAX_STEPS) return;
    if (typeof step === "function") step(stack);
  }
}

/** A PostScript calculator function; undefined when it does not parse. */
export function calculator(source: Uint8Array, outputs: number): PdfFunction | undefined {
  const parser = new PdfParser(source, 0, false);
  const open = parser.next();
  if (open?.kind !== "operator" || open.value !== "{") return undefined;
  const program = readProgram(parser, 0);
  if (!program) return undefined;
  return (inputs) => {
    const stack = [...inputs];
    run(program, stack);
    return Array.from({ length: outputs }, (_, index) => stack.at(index - outputs) ?? 0);
  };
}
