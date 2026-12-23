import type { ErrnoAddress } from "./bsd-errno";
import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { Argument } from "../objc/host";
import type { GuestImport, GuestHeap } from "./guest-imports";
import { openCharsets, type Charsets } from "./iconv-registry";
import { Unicode } from "./iconv-types";

/** Darwin errno values iconv reports. */
const Errno = { Invalid: 22, TooBig: 7, IllegalSequence: 92 } as const;
const FAILED = -1;
const HANDLE_BYTES = 4;

interface Conversion extends Charsets {
  started: boolean;
}

function transliterate(code: number, conversion: Conversion): Uint8Array | undefined {
  const text = String.fromCodePoint(code).normalize("NFD");
  const base = text.codePointAt(0);
  const candidates = base !== undefined && base !== code ? [base] : [];
  for (const candidate of [...candidates, Unicode.Replacement]) {
    const bytes = conversion.encoder.encode(candidate, conversion.started);
    if (bytes) return bytes;
  }
  return undefined;
}

/** Converts as much as fits; returns the irreversible-conversion count, or an errno. */
function convert(
  conversion: Conversion,
  input: Uint8Array,
  capacity: number,
): { consumed: number; output: number[]; irreversible: number; errno?: number } {
  const output: number[] = [];
  let at = 0,
    irreversible = 0;
  const stop = (errno: number) => ({ consumed: at, output, irreversible, errno });
  while (at < input.length) {
    const step = conversion.decoder.decode(input, at);
    if (step.kind === "incomplete") return stop(Errno.Invalid);
    if (step.kind === "invalid") {
      if (!conversion.ignore) return stop(Errno.IllegalSequence);
      at++;
      irreversible++;
      continue;
    }
    if (step.code === undefined) {
      at += step.length;
      continue;
    }
    let bytes = conversion.encoder.encode(step.code, conversion.started);
    if (!bytes && conversion.transliterate) {
      bytes = transliterate(step.code, conversion);
      irreversible++;
    }
    if (!bytes && conversion.ignore) {
      at += step.length;
      irreversible++;
      continue;
    }
    if (!bytes) return stop(Errno.IllegalSequence);
    if (output.length + bytes.length > capacity) return stop(Errno.TooBig);
    output.push(...bytes);
    conversion.started = true;
    at += step.length;
  }
  return { consumed: at, output, irreversible };
}

export function iconvImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
): Record<string, GuestImport> {
  const open = new Map<number, Conversion>();
  const fail = (code: number): number => {
    write32(cpu, errno(), code);
    return FAILED;
  };
  return {
    _iconv_open: (a) => {
      const charsets =
        a(0) && a(1) ? openCharsets(readString(cpu, a(0)), readString(cpu, a(1))) : undefined;
      const handle = charsets ? heap.zero(HANDLE_BYTES) : 0;
      if (!charsets || !handle) return fail(Errno.Invalid);
      open.set(handle, { ...charsets, started: false });
      return handle;
    },
    _iconv_close: (a) => {
      if (!open.delete(a(0))) return fail(Errno.Invalid);
      heap.free(a(0));
      return 0;
    },
    _iconv: (a) => {
      const conversion = open.get(a(0));
      if (!conversion) return fail(Errno.Invalid);
      const [inbuf, inLeft, outbuf, outLeft] = [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
        a(Argument.Fifth),
      ];
      const source = inbuf ? read32(cpu, inbuf) : 0;
      if (!inbuf || !source) {
        conversion.decoder.reset();
        conversion.started = false;
        return 0;
      }
      const length = read32(cpu, inLeft),
        capacity = read32(cpu, outLeft);
      const result = convert(conversion, cpu.read(source, length), capacity);
      const target = read32(cpu, outbuf);
      cpu.write(target, Uint8Array.from(result.output));
      write32(cpu, outbuf, target + result.output.length);
      write32(cpu, outLeft, capacity - result.output.length);
      write32(cpu, inbuf, source + result.consumed);
      write32(cpu, inLeft, length - result.consumed);
      return result.errno === undefined ? result.irreversible : fail(result.errno);
    },
  };
}
