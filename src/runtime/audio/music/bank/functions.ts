import type { GuestArguments } from "../../../ios/objc/host";
import { write32 } from "../../../memory/guest-memory";
import { fileStatus } from "../../files/imports";
import { audioURLSource } from "../../files/source";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { owned } from "../../toolbox/values";
import { MusicStatus } from "../status";
import { readSoundBank } from "./sound-bank";
import type { SoundBank } from "./sound-bank";

/** The names and bank numbers of sound banks, which nothing here can play. */
export function soundBankFunctions(host: ToolboxHost): ToolboxFunctions {
  const { cpu } = host.runtime;
  const describe = (
    args: GuestArguments,
    make: (bank: SoundBank) => Promise<number>,
  ): number | Promise<number> => {
    const [url, output] = [args(0), args(1)];
    if (!url || !output) return MusicStatus.Parameter;
    const run = async () => {
      const source = await audioURLSource(host.io, url);
      try {
        const bytes = source.size ? await source.read(0, source.size) : new Uint8Array();
        write32(cpu, output, await make(readSoundBank(bytes)));
      } finally {
        await source.close?.();
      }
    };
    return fileStatus(run());
  };
  return {
    _CopyNameFromSoundBank: (args) => describe(args, ({ name }) => owned.string(host, name)),
    _CopyInstrumentInfoFromSoundBank: (args) =>
      describe(args, async ({ instruments }) => {
        const entries: number[] = [];
        for (const { name, msb, lsb, program } of instruments)
          entries.push(
            await owned.dictionary(host, [
              ["name", await owned.string(host, name)],
              ["MSB", await owned.number(host, msb)],
              ["LSB", await owned.number(host, lsb)],
              ["program", await owned.number(host, program)],
            ]),
          );
        return owned.array(host, entries);
      }),
  };
}
