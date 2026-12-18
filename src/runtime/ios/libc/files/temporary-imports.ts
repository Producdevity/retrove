import { readString } from "../../../memory/guest-memory";
import type { GuestImport } from "../guest-imports";
import { Mode, Open } from "./constants";
import { setDescriptorMetadata } from "./descriptor-metadata";
import { Errno, FileError, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { makeDirectory, setMetadata } from "./namespace";
import { openFile } from "./open";
import { pathStat } from "./stat";
import { TEMPORARY_ATTEMPTS, fillTemplate } from "./temporary-names";

const CREATE_FLAGS = Open.ReadWrite | Open.Create | Open.Exclusive;

/** Writes candidate names into the template until `attempt` stops failing with EEXIST. */
async function fillAndTry<T>(
  fs: FileSystem,
  address: number,
  suffix: number,
  attempt: () => Promise<T>,
): Promise<T> {
  const template = readString(fs.cpu, address);
  for (let tries = 0; tries < TEMPORARY_ATTEMPTS; tries++) {
    const name = fillTemplate(template, suffix);
    if (name === undefined) raise(Errno.Invalid);
    fs.cpu.write(address, new TextEncoder().encode(name));
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof FileError) || error.errno !== Errno.Exists) throw error;
    }
  }
  return raise(Errno.Exists);
}

async function makeTemporaryFile(fs: FileSystem, address: number, suffix: number) {
  if (suffix < 0) raise(Errno.Invalid);
  return fillAndTry(fs, address, suffix, async () => {
    const fd = await openFile(fs, address, CREATE_FLAGS);
    await setDescriptorMetadata(fs, fd, { permissions: Mode.Temporary });
    return fd;
  });
}

async function makeTemporaryDirectory(fs: FileSystem, address: number): Promise<number> {
  await fillAndTry(fs, address, 0, async () => {
    await makeDirectory(fs, address);
    await setMetadata(fs, address, { permissions: Mode.PrivateDirectory });
  });
  return address;
}

/** mktemp picks a name that does not exist yet; on failure the template becomes empty. */
async function pickTemporaryName(fs: FileSystem, address: number): Promise<number> {
  const unused = async (): Promise<boolean> =>
    pathStat(fs, fs.locate(address)).then(
      () => false,
      (error: unknown) => {
        if (error instanceof FileError && error.errno === Errno.NoEntry) return true;
        throw error;
      },
    );
  try {
    await fillAndTry(fs, address, 0, async () => {
      if (!(await unused())) raise(Errno.Exists);
    });
  } catch (error) {
    if (!(error instanceof FileError)) throw error;
    fs.cpu.write(address, new Uint8Array(1));
    fs.setErrno(error.errno);
  }
  return address;
}

export function temporaryImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  return {
    _mkstemp: checked((a) => makeTemporaryFile(fs, a(0), 0)),
    _mkstemps: checked((a) => makeTemporaryFile(fs, a(0), a(1) | 0)),
    _mkdtemp: checked((a) => makeTemporaryDirectory(fs, a(0)), 0),
    _mktemp: checked((a) => pickTemporaryName(fs, a(0)), 0),
  };
}
