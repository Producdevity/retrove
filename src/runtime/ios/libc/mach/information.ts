import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../objc/host";
import type { MappedMemory } from "../darwin-memory";
import { Kern } from "./constants";

const Arg = { Port: 0, Flavour: 1, Buffer: 2, Count: 3 } as const;
const WORD_BITS = 32n;
const LOW_WORD = 0xffff_ffffn;

export interface InfoFlavour {
  readonly count: number;
  readonly fill: (words: Uint32Array) => void;
}
export function setWide(words: Uint32Array, index: number, value: bigint): void {
  words[index] = Number(value & LOW_WORD);
  words[index + 1] = Number(value >> WORD_BITS);
}
/** Fills a host or task information buffer, applying the kernel's argument checks. */
export function reply(
  cpu: MappedMemory,
  a: GuestArguments,
  port: number,
  flavours: Readonly<Record<number, InfoFlavour>>,
): number {
  if (a(Arg.Port) !== port) return Kern.SendInvalidDest;
  const flavour = flavours[a(Arg.Flavour)];
  if (!flavour || !a(Arg.Buffer) || !a(Arg.Count)) return Kern.InvalidArgument;
  if (read32(cpu, a(Arg.Count)) < flavour.count) return Kern.Failure;
  const words = new Uint32Array(flavour.count);
  flavour.fill(words);
  cpu.write(a(Arg.Buffer), new Uint8Array(words.buffer));
  write32(cpu, a(Arg.Count), flavour.count);
  return 0;
}
