import { read32, write32, readCStringBytes, type GuestMemory } from "../../memory/guest-memory";
import { WORD_BYTES } from "../abi/scalars";
import { Argument } from "../objc/host";
import { byteString } from "./byte-string";
import { Flag, Getopt, type GetoptCall } from "./getopt";
import type { GuestImport } from "./guest-imports";

const STDERR = 2;
const END = -1;
const ILLEGAL = "illegal option";
const UNKNOWN = "unknown option";

/** getopt, getopt_long, getopt_long_only and getsubopt over the guest's optarg/optind variables. */
export function getoptImports(
  cpu: GuestMemory,
  data: ReadonlyMap<string, number>,
  programName: () => string,
  writeBytes: (fd: number, bytes: Uint8Array) => Promise<number>,
): Record<string, GuestImport> {
  const scanner = new Getopt(cpu, data, programName(), UNKNOWN);
  const plain = new Getopt(cpu, data, programName(), ILLEGAL);
  const run = async (parser: Getopt, call: GetoptCall): Promise<number> => {
    const result = parser.run(call);
    for (const message of parser.messages.splice(0))
      await writeBytes(STDERR, new TextEncoder().encode(message));
    return result;
  };
  const long = (flags: number) => (a: (n: number) => number) =>
    run(scanner, {
      argc: a(0) | 0,
      argv: a(1),
      options: a(Argument.Third),
      longOptions: a(Argument.Fourth),
      index: a(Argument.Fifth),
      flags,
    });
  return {
    _getopt: (a) =>
      run(plain, {
        argc: a(0) | 0,
        argv: a(1),
        options: a(Argument.Third),
        longOptions: 0,
        index: 0,
        flags: 0,
      }),
    _getopt_long: long(Flag.Permute),
    _getopt_long_only: long(Flag.Permute | Flag.LongOnly),
    _getsubopt: (a) => subOption(cpu, data, a(0), a(1), a(Argument.Third)),
  };
}

const COMMA = 44;
const SPACE = 32;
const EQUALS = 61;

function subOption(
  cpu: GuestMemory,
  data: ReadonlyMap<string, number>,
  optionAddress: number,
  tokens: number,
  valueAddress: number,
): number {
  const byteAt = (at: number): number => cpu.read(at, 1)[0] ?? 0;
  const skippable = (c: number): boolean => c === COMMA || c === SPACE;
  const store = (name: string, value: number): void => {
    const address = data.get(name);
    if (address) write32(cpu, address, value);
  };
  store("_suboptarg", 0);
  write32(cpu, valueAddress, 0);
  let p = optionAddress ? read32(cpu, optionAddress) : 0;
  if (!p) return END;
  while (byteAt(p) && skippable(byteAt(p))) p++;
  if (!byteAt(p)) {
    write32(cpu, optionAddress, p);
    return END;
  }
  const token = p;
  while (byteAt(++p) && byteAt(p) !== COMMA && byteAt(p) !== EQUALS && byteAt(p) !== SPACE);
  if (byteAt(p)) {
    if (byteAt(p) === EQUALS) {
      cpu.write(p, Uint8Array.of(0));
      write32(cpu, valueAddress, ++p);
      while (byteAt(p) && !skippable(byteAt(p))) p++;
      if (byteAt(p)) cpu.write(p++, Uint8Array.of(0));
    } else cpu.write(p++, Uint8Array.of(0));
    while (byteAt(p) && skippable(byteAt(p))) p++;
  }
  write32(cpu, optionAddress, p);
  store("_suboptarg", token);
  const name = byteString(readCStringBytes(cpu, token));
  for (let index = 0; ; index++) {
    const candidate = read32(cpu, tokens + index * WORD_BYTES);
    if (!candidate) return END;
    if (byteString(readCStringBytes(cpu, candidate)) === name) return index;
  }
}
