import { Argument } from "../../objc/host";
import type { GuestImport } from "../guest-imports";
import { Mode, PATH_LIMIT } from "./constants";
import { setDescriptorMetadata } from "./descriptor-metadata";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { modifiedFromTimevals, modifiedFromUtimbuf } from "./file-times";
import { setMetadata } from "./namespace";
import { descriptorStat, pathStat } from "./stat";
import type { Located } from "./types";

const MOBILE_USER = 501;
/** The save container is owned by uid 501 (mobile); stat reports 0, so both name the owner. */
const OWNERS: ReadonlySet<number> = new Set([0, MOBILE_USER, -1 >>> 0]);
const DEFAULT_UMASK = 0o22;
const UMASK_BITS = 0o777;

function requireOwner(fs: FileSystem, address: number, user: number, group: number): Promise<void> {
  return pathStat(fs, fs.locate(address)).then(() => {
    if (!OWNERS.has(user >>> 0) || !OWNERS.has(group >>> 0)) raise(Errno.Perm);
  });
}

/** Creating a name this file system cannot hold: EEXIST, a missing parent, a read-only bundle, else `unsupported`. */
async function refuseCreate(fs: FileSystem, address: number, unsupported: number): Promise<never> {
  const located = fs.locate(address);
  const exists = await pathStat(fs, located).then(
    () => true,
    () => false,
  );
  if (exists) raise(Errno.Exists);
  if (located.bundle !== undefined) raise(Errno.ReadOnly);
  const { home } = located;
  await fs.run("readonly", ({ paths }) => fs.requireParent(paths, home));
  return raise(unsupported);
}

function realPath(fs: FileSystem, located: Located, output: number): number {
  const text = `/${located.bundle ?? located.home}`;
  const bytes = new TextEncoder().encode(`${text}\0`);
  if (bytes.length > PATH_LIMIT) raise(Errno.NameTooLong);
  const buffer = output || fs.heap.zero(PATH_LIMIT);
  if (!buffer) raise(Errno.NoMemory);
  fs.cpu.write(buffer, bytes);
  return buffer;
}

function workingDirectory(fs: FileSystem, buffer: number): number {
  if (!buffer) raise(Errno.Fault);
  const bytes = new TextEncoder().encode(`${fs.currentDirectory}\0`);
  if (bytes.length > PATH_LIMIT) raise(Errno.NameTooLong);
  fs.cpu.write(buffer, bytes);
  return buffer;
}

function changeToDescriptor(fs: FileSystem, fd: number): number {
  const { directory } = fs.fdFor(fd);
  if (!directory) raise(Errno.NotDirectory);
  fs.currentDirectory = `/${directory.bundle ?? directory.home}`;
  return 0;
}

async function directoryDescriptor(fs: FileSystem, handle: number): Promise<number> {
  const stream = fs.directoryStreams.get(handle);
  if (!stream) raise(Errno.BadDescriptor);
  if (stream.descriptor !== undefined && fs.fds.has(stream.descriptor)) return stream.descriptor;
  const fd = fs.allocateDescriptor();
  fs.fds.set(fd, { mode: 0, offset: 0, append: false, directory: stream.located });
  stream.descriptor = fd;
  return fd;
}

function permissionBits(mode: number): number {
  return mode & Mode.Permissions;
}

export function pathExtraImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  const chown = checked((a) => requireOwner(fs, a(0), a(1), a(Argument.Third)).then(() => 0));
  return {
    _chown: chown,
    _lchown: chown,
    _fchown: checked(async (a) => {
      await descriptorStat(fs, a(0));
      if (!OWNERS.has(a(1)) || !OWNERS.has(a(Argument.Third))) raise(Errno.Perm);
      return 0;
    }),
    _fchmod: checked((a) => setDescriptorMetadata(fs, a(0), { permissions: permissionBits(a(1)) })),
    _lchmod: checked((a) => setMetadata(fs, a(0), { permissions: permissionBits(a(1)) })),
    _futimes: checked((a) =>
      setDescriptorMetadata(fs, a(0), { modified: modifiedFromTimevals(fs.cpu, a(1)) }),
    ),
    _lutimes: checked((a) =>
      setMetadata(fs, a(0), { modified: modifiedFromTimevals(fs.cpu, a(1)) }),
    ),
    _utime: checked((a) => setMetadata(fs, a(0), { modified: modifiedFromUtimbuf(fs.cpu, a(1)) })),
    _readlink: checked(async (a) => {
      await pathStat(fs, fs.locate(a(0)));
      return raise(Errno.Invalid);
    }),
    _symlink: checked((a) => refuseCreate(fs, a(1), Errno.NotSupported)),
    _link: checked(async (a) => {
      const source = await pathStat(fs, fs.locate(a(0)));
      if ((source.mode & Mode.TypeMask) === Mode.Directory) raise(Errno.Perm);
      return refuseCreate(fs, a(1), Errno.NotSupported);
    }),
    _mkfifo: checked((a) => refuseCreate(fs, a(0), Errno.NotSupported)),
    _mknod: checked(async (a) => {
      if (!a(0)) raise(Errno.Fault);
      return raise(Errno.Perm);
    }),
    _realpath: checked(
      async (a) => {
        const located = fs.locate(a(0));
        await pathStat(fs, located);
        return realPath(fs, located, a(1));
      },
      0,
      "realpath",
    ),
    _getwd: checked((a) => workingDirectory(fs, a(0)), 0),
    _fchdir: checked((a) => changeToDescriptor(fs, a(0))),
    _dirfd: checked((a) => directoryDescriptor(fs, a(0))),
    _chflags: checked(async (a) => {
      await pathStat(fs, fs.locate(a(0)));
      return raise(Errno.NotSupported);
    }),
    _chroot: checked(() => raise(Errno.Perm)),
  };
}

export function attributeImports(fs: FileSystem): Record<string, GuestImport> {
  const checked = fs.checked.bind(fs);
  let creationMask = DEFAULT_UMASK;
  const unsupportedAttribute = checked(async (a) => {
    await descriptorStat(fs, a(0));
    const { bundle, directory } = fs.fdFor(a(0));
    return raise(
      bundle !== undefined || directory?.bundle !== undefined ? Errno.ReadOnly : Errno.NotSupported,
    );
  });
  return {
    _umask: (a) => {
      const previous = creationMask;
      creationMask = a(0) & UMASK_BITS;
      return previous;
    },
    _sync: () => undefined,
    _isatty: checked((a) => {
      if (!fs.isStandard(a(0))) fs.fdFor(a(0));
      return raise(Errno.NotTerminal);
    }, 0),
    _ttyname: checked((a) => {
      if (!fs.isStandard(a(0))) fs.fdFor(a(0));
      return raise(Errno.NotTerminal);
    }, 0),
    _ttyname_r: (a) => {
      if (!fs.isStandard(a(0)) && !fs.fds.has(a(0))) return Errno.BadDescriptor;
      return Errno.NotTerminal;
    },
    _fgetxattr: checked(async (a) => {
      await descriptorStat(fs, a(0));
      return raise(Errno.AttributeNotFound);
    }),
    _fremovexattr: checked(async (a) => {
      await descriptorStat(fs, a(0));
      return raise(Errno.AttributeNotFound);
    }),
    _fsetxattr: unsupportedAttribute,
    _listxattr: checked(async (a) => {
      await pathStat(fs, fs.locate(a(0)));
      return 0;
    }),
    _flistxattr: checked(async (a) => {
      await descriptorStat(fs, a(0));
      return 0;
    }),
    _fchflags: unsupportedAttribute,
  };
}
