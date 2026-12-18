import { floatBits, writeDouble, WORD_BYTES } from "../abi/scalars";
import { Argument, FoundationClass, type FoundationHost } from "../objc/host";
import { writeDecimal } from "./decimal/struct";
import { parseDecimal } from "./decimal/value";
import type { ScannerHost, ScannerState } from "./scanner-host";

const BYTE_BITS = 8;
const WIDE_BIT_COUNT = 64;
const WORD_BITS = BigInt(WORD_BYTES * BYTE_BITS);
const WORD_MASK = (BigInt(1) << WORD_BITS) - BigInt(1);

function writeWide(host: FoundationHost, address: number, value: bigint): void {
  const bits = BigInt.asUintN(WIDE_BIT_COUNT, value);
  host.write(address, Number(bits & WORD_MASK));
  host.write(address + WORD_BYTES, Number(bits >> WORD_BITS));
}

/** The scan methods whose results are wider than a register or are not integers. */
export function installWideScans(host: ScannerHost, state: (self: number) => ScannerState): void {
  const scan = (selector: string, read: (state: ScannerState) => bigint | null) =>
    host.method(FoundationClass.Scanner, false, selector, (self, args) => {
      const value = read(state(self));
      if (value === null) return 0;
      if (args(Argument.First)) writeWide(host, args(Argument.First), value);
      return 1;
    });
  scan("scanLongLong:", ({ scanner }) => scanner.longLong());
  scan("scanUnsignedLongLong:", ({ scanner }) => scanner.unsignedLongLong());
  scan("scanHexLongLong:", ({ scanner }) => scanner.hexLongLong());
  host.method(FoundationClass.Scanner, false, "scanHexFloat:", (self, args) => {
    const value = state(self).scanner.hexFloat();
    if (value === null) return 0;
    if (args(Argument.First)) host.write(args(Argument.First), floatBits(value));
    return 1;
  });
  host.method(FoundationClass.Scanner, false, "scanHexDouble:", (self, args) => {
    const value = state(self).scanner.hexFloat();
    if (value === null) return 0;
    if (args(Argument.First))
      writeDouble((at, word) => host.write(at, word), args(Argument.First), value);
    return 1;
  });
  host.method(FoundationClass.Scanner, false, "scanDecimal:", (self, args) => {
    const { scanner } = state(self);
    const start = scanner.location;
    const text = scanner.decimalText();
    if (text === null) return 0;
    const value = parseDecimal(text, true);
    if (!value) {
      scanner.location = start;
      return 0;
    }
    if (args(Argument.First)) writeDecimal(host, args(Argument.First), value);
    return 1;
  });
}
