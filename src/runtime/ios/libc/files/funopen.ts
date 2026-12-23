import { read32 } from "../../../memory/guest-memory";
import type { GuestImport } from "../guest-imports";
import type { CallGuest } from "../system/types";
import { INT64_BITS, Open, WORD_BITS } from "./constants";
import { Errno, raise } from "./errno";
import type { FileSystem } from "./file-system";
import { newStream } from "./streams";
import type { DescriptorDevice } from "./types";

const MAX_CALLBACK_BYTES = 0x7fffffff;
const SEEK_FAILED = 0xffffffff;
const Callback = { Cookie: 0, Read: 1, Write: 2, Seek: 3, Close: 4 } as const;

/** Guest errno after a callback that returned a negative result; EIO when it left none. */
function callbackFailure(fs: FileSystem): never {
  return raise(read32(fs.cpu, fs.errno()) || Errno.Io);
}

function callbackDevice(fs: FileSystem, callGuest: CallGuest, a: (n: number) => number) {
  // The callbacks run in later calls, whose arguments are others.
  const cookie = a(Callback.Cookie),
    seek = a(Callback.Seek),
    close = a(Callback.Close);
  const transfer = (callback: number) => async (pointer: number, count: number) => {
    if (!callback) raise(Errno.BadDescriptor);
    const done =
      (await callGuest(callback, [cookie, pointer, Math.min(count, MAX_CALLBACK_BYTES)])) | 0;
    return done < 0 ? callbackFailure(fs) : done;
  };
  const device: DescriptorDevice = {
    read: transfer(a(Callback.Read)),
    write: transfer(a(Callback.Write)),
    async close() {
      if (close) await callGuest(close, [cookie]);
    },
  };
  if (seek)
    device.seek = async (distance, origin) => {
      const wide = BigInt.asUintN(INT64_BITS, distance);
      const low = Number(BigInt.asUintN(Number(WORD_BITS), wide)),
        high = Number(wide >> WORD_BITS);
      const position = await callGuest(seek, [cookie, low, high, origin]);
      return position >>> 0 === SEEK_FAILED ? callbackFailure(fs) : BigInt(position >>> 0);
    };
  return device;
}

/** funopen: a FILE whose reads, writes, seeks and close call back into guest functions. */
export function funopenImports(fs: FileSystem, callGuest: CallGuest): Record<string, GuestImport> {
  return {
    _funopen: fs.checked((a) => {
      const readable = a(Callback.Read) !== 0,
        writable = a(Callback.Write) !== 0;
      if (!readable && !writable) raise(Errno.Invalid);
      const access =
        readable && writable ? Open.ReadWrite : readable ? Open.ReadOnly : Open.WriteOnly;
      const fd = fs.allocateDescriptor();
      fs.fds.set(fd, {
        device: callbackDevice(fs, callGuest, a),
        mode: access,
        offset: 0,
        append: false,
      });
      return newStream(fs, fd, access);
    }, 0),
  };
}
