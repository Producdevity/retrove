import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import type { ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { ASBD_BYTES, readDescription, tag } from "../audio-file-format";
import { ExtendedStatus } from "../client-format";
import { ClientStream } from "../extended-conversion";
import { fileStatus } from "../imports";
import { sampleReader } from "../sample-reader";
import { AudioFileError, AudioFileStatus } from "../types";
import { createWritable, ERASE } from "../write/imports";
import { urlStorage } from "../write/storage";
import { FrameOutput } from "./output";

const Create = { URL: 0, Type: 1, Format: 2, Flags: 4, Output: 5 } as const;
const Wrap = { File: 0, Writing: 1, Output: 2 } as const;
const Write = { File: 0, Frames: 1, Buffers: 2 } as const;
const BYTE_MASK = 0xff;
const DATA_FORMAT = tag("dfmt");

async function create(host: ToolboxHost, args: GuestArguments): Promise<void> {
  const { cpu } = host.runtime,
    { url, type, erase, output } = {
      url: args(Create.URL),
      type: args(Create.Type),
      erase: !!(args(Create.Flags) & ERASE),
      output: args(Create.Output),
    },
    format = readDescription(cpu.read(args(Create.Format), ASBD_BYTES));
  write32(cpu, output, 0);
  const record = await createWritable(type, format, () => urlStorage(host.io, url, erase));
  const handle = host.extended.add({
    record,
    reader: undefined,
    stream: undefined,
    output: new FrameOutput(cpu, record, format, 0),
    client: undefined,
  });
  write32(cpu, output, handle);
}

async function wrap(host: ToolboxHost, args: GuestArguments): Promise<void> {
  const { cpu } = host.runtime,
    record = host.files.get(args(Wrap.File)),
    writing = !!(args(Wrap.Writing) & BYTE_MASK),
    output = args(Wrap.Output);
  if (!record) throw new AudioFileError(AudioFileStatus.NotOpen);
  write32(cpu, output, 0);
  if (writing) {
    const description = record.props.get(DATA_FORMAT);
    if (!record.writer || !description) throw new AudioFileError(AudioFileStatus.Permissions);
    const format = readDescription(description),
      frames = record.count * format.packetFrames;
    write32(
      cpu,
      output,
      host.extended.add({
        record,
        reader: undefined,
        stream: undefined,
        output: new FrameOutput(cpu, record.writer, format, frames),
        wrapped: true,
        client: undefined,
      }),
    );
    return;
  }
  const reader = await sampleReader(record),
    stream = reader && new ClientStream(reader);
  write32(
    cpu,
    output,
    host.extended.add({ record, reader, stream, wrapped: true, client: undefined }),
  );
}

/** ExtAudioFile for files open for writing, or opened as AudioFileIDs. */
export function extendedWriting(host: ToolboxHost): ToolboxFunctions {
  const write = (args: GuestArguments): number | Promise<number> => {
    const file = host.extended.find(args(Write.File)),
      frames = args(Write.Frames),
      list = args(Write.Buffers);
    if (!file) return AudioFileStatus.Parameter;
    if (!(file.output instanceof FrameOutput)) return ExtendedStatus.InvalidOperationOrder;
    // Without buffers the asynchronous call only gets ready.
    if (!frames) return 0;
    if (!list || !read32(host.runtime.cpu, list)) return AudioFileStatus.Parameter;
    return fileStatus(file.output.write(frames, list));
  };
  return {
    _ExtAudioFileCreateWithURL: (args) =>
      args(Create.URL) && args(Create.Format) && args(Create.Output)
        ? fileStatus(create(host, args))
        : AudioFileStatus.Parameter,
    _ExtAudioFileWrapAudioFileID: (args) =>
      args(Wrap.Output) ? fileStatus(wrap(host, args)) : AudioFileStatus.Parameter,
    _ExtAudioFileWrite: write,
    // Writes go to memory here, so the call can wait for them and report their own errors.
    _ExtAudioFileWriteAsync: write,
  };
}
