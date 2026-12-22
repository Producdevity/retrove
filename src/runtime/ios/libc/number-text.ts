import { write32, type GuestMemory } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import { fixedDigits, significantDigits } from "./decimal-digits";
import { f64 } from "./float-words";
import type { GuestHeap } from "./guest-imports";
import type { SystemImport } from "./system/types";

const EXPONENT_DIGITS = 2;

const negative = (value: number): boolean => value < 0 || Object.is(value, -0);
const special = (value: number): string => (Number.isNaN(value) ? "nan" : "inf");

/** gcvt's text: plain notation while the point lies within the digits, otherwise an exponent. */
function generalText(value: number, count: number): string {
  if (!count) return "";
  const sign = negative(value) ? "-" : "";
  if (!Number.isFinite(value)) return `${sign}${special(value)}`.slice(0, Math.max(0, count));
  const { digits, point } = value ? significantDigits(value, count) : { digits: "0", point: 1 };
  if (point < 0 || point > count) {
    const exponent = point - 1,
      power = String(Math.abs(exponent)).padStart(EXPONENT_DIGITS, "0");
    return `${sign}${digits.slice(0, 1)}.${digits.slice(1)}e${exponent < 0 ? "-" : "+"}${power}`;
  }
  const whole = digits.slice(0, point).padEnd(point, "0"),
    fraction = digits.slice(point);
  return `${sign}${fraction ? `${whole || "0"}.${fraction}` : whole}`;
}

/** ecvt, fcvt and gcvt; the first two answer in a buffer the next call replaces. */
export function numberTextImports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "string" | "free">,
): Record<string, SystemImport> {
  let shared = 0;
  const convert =
    (fixed: boolean): SystemImport =>
    (a) => {
      const value = f64(a, 0),
        count = a(Argument.Third) | 0,
        answer = (digits: string, point: number, sign: boolean): number => {
          write32(cpu, a(Argument.Fourth), point);
          write32(cpu, a(Argument.Fifth), Number(sign));
          if (shared) heap.free(shared);
          return (shared = heap.string(digits));
        };
      if (!count) return answer("", 0, value < 0);
      const width = Math.abs(count);
      if (!value) return answer("0".padEnd(width, "0"), fixed ? 0 : 1, false);
      if (!Number.isFinite(value)) return answer(special(value), 0, negative(value));
      const { digits, point } = fixed ? fixedDigits(value, count) : significantDigits(value, count);
      return answer(digits.padEnd(fixed ? width + point : width, "0"), point, value < 0);
    };
  return {
    _ecvt: convert(false),
    _fcvt: convert(true),
    _gcvt: (a) => {
      const text = generalText(f64(a, 0), a(Argument.Third) | 0);
      cpu.write(a(Argument.Fourth), new TextEncoder().encode(`${text}\0`));
      return a(Argument.Fourth);
    },
  };
}
