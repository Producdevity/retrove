import { installFormatters } from "./formatters";
import { Argument } from "../objc/host";
import type { GuestArguments } from "../objc/host";
import type { FoundationContext } from "./host/types";

const CLASS = "NSByteCountFormatter";
/** NSByteCountFormatterCountStyle. */
const CountStyle = { File: 0, Memory: 1, Decimal: 2, Binary: 3 } as const;
const DECIMAL_BASE = 1000;
const BINARY_BASE = 1024;
const UNITS = ["bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"] as const;
/** NSByteCountFormatterUnits is a bit per entry of UNITS; zero means the defaults. */
const ALL_UNITS = 0xffff;
const WIDE_BITS = 64;
const WORD_BITS = 32n;
const MEGABYTE_INDEX = 2;
const GIGABYTE_INDEX = 3;
const NON_ADAPTIVE_DIGITS = 2;
const LARGE_UNIT_DIGITS = 2;
const ZERO = BigInt(0);
interface Settings {
  style: number;
  allowedUnits: number;
  nonnumeric: boolean;
  actualCount: boolean;
  count: boolean;
  unit: boolean;
  adaptive: boolean;
  zeroPads: boolean;
}
const defaults = (): Settings => ({
  style: CountStyle.File,
  allowedUnits: 0,
  nonnumeric: true,
  actualCount: false,
  count: true,
  unit: true,
  adaptive: true,
  zeroPads: false,
});
const FLAGS = [
  ["allowsNonnumericFormatting", "nonnumeric"],
  ["includesActualByteCount", "actualCount"],
  ["includesCount", "count"],
  ["includesUnit", "unit"],
  ["isAdaptive", "adaptive"],
  ["zeroPadsFractionDigits", "zeroPads"],
] as const;
const grouped = new Intl.NumberFormat("en-US");
const wide = (args: GuestArguments, index: number): bigint =>
  BigInt.asIntN(WIDE_BITS, BigInt(args(index)) | (BigInt(args(index + 1)) << WORD_BITS));

function digitsFor(unit: number, settings: Settings): number {
  if (!settings.adaptive) return unit ? NON_ADAPTIVE_DIGITS : 0;
  if (unit >= GIGABYTE_INDEX) return LARGE_UNIT_DIGITS;
  return unit === MEGABYTE_INDEX ? 1 : 0;
}
/** Index of the unit a count is shown in, and the count in that unit. */
function scale(bytes: number, settings: Settings): { unit: number; value: number } {
  const base =
    settings.style === CountStyle.Decimal || settings.style === CountStyle.File
      ? DECIMAL_BASE
      : BINARY_BASE;
  const mask = settings.allowedUnits || ALL_UNITS;
  const allowed = UNITS.map((_, index) => index).filter((index) => mask & (1 << index));
  const choices = allowed.length ? allowed : [1];
  let unit = choices[0] ?? 0;
  if (!bytes) return { unit: choices.includes(1) ? 1 : unit, value: 0 };
  for (const index of choices) if (index === choices[0] || bytes >= base ** index) unit = index;
  const rounded = (at: number) => Number((bytes / base ** at).toFixed(digitsFor(at, settings)));
  const next = choices.find((index) => index > unit);
  if (next !== undefined && settings.adaptive && rounded(unit) >= base) unit = next;
  return { unit, value: bytes / base ** unit };
}
export function formatByteCount(count: bigint, settings: Settings): string {
  const negative = count < ZERO;
  const bytes = Number(negative ? -count : count);
  const { unit, value } = scale(bytes, settings);
  const digits = digitsFor(unit, settings);
  const number = grouped.format(Number(value.toFixed(digits)));
  const padded = settings.zeroPads && digits ? value.toFixed(digits) : number;
  const unitName = unit === 0 && bytes === 1 ? "byte" : (UNITS[unit] ?? "");
  const zero = bytes === 0 && settings.nonnumeric && settings.count;
  const parts: string[] = [];
  if (settings.count) parts.push(zero ? "Zero" : `${negative ? "-" : ""}${padded}`);
  if (settings.unit) parts.push(unitName);
  let text = parts.join(" ");
  if (settings.actualCount && unit)
    text += ` (${grouped.format(Number(count))} ${bytes === 1 ? "byte" : "bytes"})`;
  return text;
}
class ByteCountFormatters {
  private readonly settings = new Map<number, Settings>();
  constructor(private readonly ctx: FoundationContext) {}
  private of(self: number): Settings {
    let found = this.settings.get(self);
    if (!found) this.settings.set(self, (found = defaults()));
    return found;
  }
  private text(value: string): number {
    return this.ctx.autorelease(this.ctx.string(value));
  }
  install(): void {
    const { method } = this.ctx;
    installFormatters(this.ctx);
    this.ctx.hostClass(CLASS, "NSFormatter");
    method(CLASS, false, "init", (self) => {
      this.of(self);
      return self;
    });
    method(CLASS, true, "stringFromByteCount:countStyle:", (_cls, args) =>
      this.text(
        formatByteCount(wide(args, Argument.First), { ...defaults(), style: args(Argument.Third) }),
      ),
    );
    method(CLASS, false, "stringFromByteCount:", (self, args) =>
      this.text(formatByteCount(wide(args, Argument.First), this.of(self))),
    );
    method(CLASS, false, "stringForObjectValue:", async (self, args) => {
      const value = args(Argument.First);
      if (!value || !this.ctx.isKind(value, "NSNumber")) return 0;
      const count = await this.ctx.send(value, "longLongValue");
      const bytes =
        typeof count === "bigint" ? count : BigInt(typeof count === "number" ? count : 0);
      return this.text(formatByteCount(bytes, this.of(self)));
    });
    method(CLASS, false, "countStyle", (self) => this.of(self).style);
    method(CLASS, false, "setCountStyle:", (self, args) => {
      this.of(self).style = args(Argument.First);
    });
    method(CLASS, false, "allowedUnits", (self) => this.of(self).allowedUnits);
    method(CLASS, false, "setAllowedUnits:", (self, args) => {
      this.of(self).allowedUnits = args(Argument.First);
    });
    for (const [getter, key] of FLAGS) {
      const setter = `set${getter.replace(/^is/, "").replace(/^./, (c) => c.toUpperCase())}:`;
      method(CLASS, false, getter, (self) => (this.of(self)[key] ? 1 : 0));
      method(CLASS, false, setter, (self, args) => {
        this.of(self)[key] = !!args(Argument.First);
      });
    }
    method(CLASS, false, "dealloc", (self) => {
      this.settings.delete(self);
      this.ctx.destroy(self);
    });
  }
}
export function installByteCountFormatter(ctx: FoundationContext): void {
  new ByteCountFormatters(ctx).install();
}
