import type { GuestMemory } from "../../../memory/guest-memory";
import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import type { GuestCall, GuestHeap } from "../../guest-host";
import {
  ASBD_BYTES,
  bytesView,
  readDescription,
  tag,
  UNSUPPORTED_TYPE,
} from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import type { Container } from "../audio-file-inspect";
import { fileStatus, signedOffset } from "../imports";
import type { AudioFileIO } from "../source";
import { AudioFileError, AudioFileStatus } from "../types";
import type { AudioFileImport, AudioFileRecord, FileWriter, PacketBytes } from "../types";
import { checkFormat } from "./container";
import { callbackStorage, urlStorage } from "./storage";
import type { AudioStorage } from "./storage";
import { WritableFile } from "./writable-file";

const Create = { URL: 0, Type: 1, Format: 2, Flags: 3, Output: 4 } as const;
const Initialize = {
  Client: 0,
  Read: 1,
  Write: 2,
  SetSize: 4,
  Type: 5,
  Format: 6,
  Output: 8,
} as const;
const WriteBytes = { Low: 2, High: 3, Count: 4, Data: 5 } as const;
const WritePackets = { Bytes: 2, Descriptions: 3, Low: 4, High: 5, Count: 6, Data: 7 } as const;
const UserData = { Name: 1, Count: 2, Index: 2, Size: 3, Data: 4 } as const;
const Description = { Bytes: 16, Frames: 8, Size: 12 } as const;
/** kAudioFileFlags_EraseFile. */
export const ERASE = 1;
const INVALID_CHUNK = tag("chk?");
export const CONTAINERS: readonly Container[] = ["caff", "WAVE", "AIFF", "AIFC"];

interface Packets {
  readonly bytes: Uint8Array;
  readonly packets: readonly PacketBytes[];
}

/** The packets that `count` descriptions name, joined into one run of bytes. */
function gather(cpu: GuestMemory, descriptions: number, count: number, data: number): Packets {
  const view = bytesView(cpu.read(descriptions, count * Description.Bytes)),
    packets: PacketBytes[] = [],
    parts: Uint8Array[] = [];
  let length = 0;
  for (let at = 0; at < view.byteLength; at += Description.Bytes) {
    const bytes = view.getUint32(at + Description.Size, true);
    packets.push({ bytes, frames: view.getUint32(at + Description.Frames, true) });
    parts.push(cpu.read(data + Number(view.getBigInt64(at, true)), bytes));
    length += bytes;
  }
  const joined = new Uint8Array(length);
  let position = 0;
  for (const part of parts) {
    joined.set(part, position);
    position += part.length;
  }
  return { bytes: joined, packets };
}

async function writeBytes(
  cpu: GuestMemory,
  writer: FileWriter,
  args: GuestArguments,
): Promise<void> {
  const count = args(WriteBytes.Count),
    data = args(WriteBytes.Data);
  if (!count || !data) throw new AudioFileError(AudioFileStatus.Parameter);
  const length = read32(cpu, count);
  write32(cpu, count, 0);
  const start = signedOffset(args(WriteBytes.Low), args(WriteBytes.High));
  await writer.writeBytes(start, cpu.read(data, length));
  write32(cpu, count, length);
}
async function writePackets(
  cpu: GuestMemory,
  writer: FileWriter,
  args: GuestArguments,
  file: AudioFileRecord,
): Promise<void> {
  const pointer = args(WritePackets.Count),
    data = args(WritePackets.Data),
    descriptions = args(WritePackets.Descriptions);
  if (!pointer || !data || (file.offsets && !descriptions))
    throw new AudioFileError(AudioFileStatus.Parameter);
  const start = signedOffset(args(WritePackets.Low), args(WritePackets.High));
  let count = read32(cpu, pointer);
  write32(cpu, pointer, 0);
  if (file.offsets) {
    const { bytes, packets } = gather(cpu, descriptions, count, data);
    await writer.writePackets(start, bytes, packets);
  } else {
    count = Math.min(count, Math.floor(args(WritePackets.Bytes) / file.packetBytes));
    await writer.writePackets(start, cpu.read(data, count * file.packetBytes), []);
  }
  write32(cpu, pointer, count);
}
/** Reads a chunk; without an output only its size is reported. */
async function userData(
  cpu: GuestMemory,
  file: AudioFileRecord,
  args: GuestArguments,
  copy: boolean,
): Promise<void> {
  const size = args(UserData.Size),
    output = args(UserData.Data);
  if (!size || (copy && !output)) throw new AudioFileError(AudioFileStatus.Parameter);
  const data = await file.chunks?.read(args(UserData.Name), args(UserData.Index));
  if (!data) throw new AudioFileError(INVALID_CHUNK);
  const length = copy ? Math.min(read32(cpu, size), data.length) : data.length;
  if (copy) cpu.write(output, data.subarray(0, length));
  write32(cpu, size, length);
}

const setChunk = (writer: FileWriter, args: GuestArguments, data: Uint8Array | null) => {
  const status = writer.setChunk(args(UserData.Name), args(UserData.Index), data);
  return status ? Promise.reject(new AudioFileError(status)) : Promise.resolve();
};

/** Starts a file of the AudioFileTypeID `type` for sound data of the given format. */
export async function createWritable(
  type: number,
  format: StreamFormat,
  storage: () => Promise<AudioStorage>,
): Promise<WritableFile> {
  const container = CONTAINERS.find((name) => tag(name) === type);
  if (!container) throw new AudioFileError(UNSUPPORTED_TYPE);
  checkFormat(container, format);
  const file = new WritableFile(await storage(), container, format);
  // The file is valid from the start, even if no sound data follows.
  await file.flush();
  return file;
}

/** The AudioFile calls that create a file at a URL or behind callbacks. */
export function audioFileCreation(
  cpu: GuestMemory,
  heap: GuestHeap,
  guest: GuestCall,
  io: AudioFileIO,
  register: (file: AudioFileRecord) => number,
): Record<string, AudioFileImport> {
  async function create(
    type: number,
    description: number,
    output: number,
    storage: () => Promise<AudioStorage>,
  ): Promise<void> {
    const format = readDescription(cpu.read(description, ASBD_BYTES));
    write32(cpu, output, register(await createWritable(type, format, storage)));
  }
  return {
    _AudioFileCreateWithURL: (args) => {
      const url = args(Create.URL),
        format = args(Create.Format),
        output = args(Create.Output);
      if (!url || !format || !output) return AudioFileStatus.Parameter;
      write32(cpu, output, 0);
      return fileStatus(
        create(args(Create.Type), format, output, () =>
          urlStorage(io, url, !!(args(Create.Flags) & ERASE)),
        ),
      );
    },
    _AudioFileInitializeWithCallbacks: (args) => {
      const format = args(Initialize.Format),
        output = args(Initialize.Output);
      const procs = {
        client: args(Initialize.Client),
        read: args(Initialize.Read),
        write: args(Initialize.Write),
        resize: args(Initialize.SetSize),
      };
      if (!format || !output || !procs.read || !procs.write || !procs.resize)
        return AudioFileStatus.Parameter;
      write32(cpu, output, 0);
      return fileStatus(
        create(args(Initialize.Type), format, output, () =>
          Promise.resolve(callbackStorage(cpu, heap, guest, procs)),
        ),
      );
    },
  };
}

/** The AudioFile calls that add sound data and edit chunks. */
export function audioFileWriting(
  cpu: GuestMemory,
  files: ReadonlyMap<number, AudioFileRecord>,
): Record<string, AudioFileImport> {
  const withWriter =
    (
      action: (writer: FileWriter, args: GuestArguments, file: AudioFileRecord) => Promise<void>,
    ): AudioFileImport =>
    (args) => {
      const file = files.get(args(0));
      if (!file) return AudioFileStatus.NotOpen;
      return file.writer
        ? fileStatus(action(file.writer, args, file))
        : AudioFileStatus.Permissions;
    };

  const withFile =
    (action: (file: AudioFileRecord, args: GuestArguments) => Promise<void>): AudioFileImport =>
    (args) => {
      const file = files.get(args(0));
      return file ? fileStatus(action(file, args)) : AudioFileStatus.NotOpen;
    };
  return {
    _AudioFileWriteBytes: withWriter((writer, args) => writeBytes(cpu, writer, args)),
    _AudioFileWritePackets: withWriter((writer, args, file) =>
      writePackets(cpu, writer, args, file),
    ),
    _AudioFileOptimize: withWriter((writer) => writer.optimize()),
    _AudioFileCountUserData: (args) => {
      const file = files.get(args(0));
      if (!file) return AudioFileStatus.NotOpen;
      if (!args(UserData.Count)) return AudioFileStatus.Parameter;
      write32(cpu, args(UserData.Count), file.chunks?.count(args(UserData.Name)) ?? 0);
      return 0;
    },
    _AudioFileGetUserDataSize: withFile((file, args) => userData(cpu, file, args, false)),
    _AudioFileGetUserData: withFile((file, args) => userData(cpu, file, args, true)),
    _AudioFileSetUserData: withWriter((writer, args) =>
      setChunk(writer, args, cpu.read(args(UserData.Data), args(UserData.Size)).slice()),
    ),
    _AudioFileRemoveUserData: withWriter((writer, args) => setChunk(writer, args, null)),
  };
}
