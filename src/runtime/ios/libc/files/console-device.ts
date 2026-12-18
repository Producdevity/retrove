import { CONSOLE_WRITE_LIMIT, Open, Standard } from "./constants";
import type { FileSystem } from "./file-system";
import type { DescriptorDevice, OpenFile } from "./types";

/** The host console behind stdin, stdout and stderr: input is always at end of file. */
export class ConsoleDevice implements DescriptorDevice {
  constructor(private readonly fs: FileSystem) {}

  read(): number {
    return 0;
  }

  write(pointer: number, count: number): number {
    this.fs.log(
      new TextDecoder().decode(this.fs.cpu.read(pointer, Math.min(count, CONSOLE_WRITE_LIMIT))),
    );
    return count;
  }

  close(): void {}
}

/** Turns an inherited standard stream into an open file so dup and dup2 can share it. */
export function openStandard(fs: FileSystem, fd: number): OpenFile {
  const file: OpenFile = {
    mode: fd === Standard.Input ? Open.ReadOnly : Open.WriteOnly,
    offset: 0,
    append: false,
    device: new ConsoleDevice(fs),
  };
  fs.fds.set(fd, file);
  return file;
}
