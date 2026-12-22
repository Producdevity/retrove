import { Argument } from "../../objc/host";
import { writeArchiveFile } from "../archives/file-writer";
import { protectWritten } from "../file-protection";
import type { HostFiles } from "./host-files";

const WRITE_UNKNOWN = 512;
const ERROR_DOMAIN = "NSCocoaErrorDomain";
const DATA_POINTER_OFFSET = 4;
const DATA_LENGTH_OFFSET = 8;

export function archiveWriter(files: HostFiles): Parameters<typeof writeArchiveFile>[0] {
  const { heap, cpu } = files.host;
  return {
    unique: () => crypto.randomUUID(),
    open: (path, flags) => files.pathCall(path, (pointer) => files.invoke("_open", pointer, flags)),
    close: (descriptor) => files.invoke("_close", descriptor),
    rename: (source, dest) =>
      files.pathCall(source, (from) =>
        files.pathCall(dest, (to) => files.invoke("_rename", from, to)),
      ),
    remove: (path) => files.pathCall(path, (pointer) => files.invoke("_unlink", pointer)),
    async write(descriptor, bytes) {
      const pointer = heap.alloc(bytes.length);
      try {
        cpu.write(pointer, bytes);
        return await files.invoke("_write", descriptor, pointer, bytes.length);
      } finally {
        heap.free(pointer);
      }
    },
  };
}

/** NSData writes go through a temporary file and rename, which also satisfies non-atomic writes. */
export function installDataWrites(
  files: HostFiles,
  writer: ReturnType<typeof archiveWriter>,
): void {
  const { host } = files;
  const { method, send } = host;
  const write = async (self: number, path: number): Promise<boolean> =>
    Boolean(path) &&
    (await writeArchiveFile(
      writer,
      host.text(path),
      host.cpu.read(host.read(self + DATA_POINTER_OFFSET), host.read(self + DATA_LENGTH_OFFSET)),
    ));
  method("NSData", false, "writeToFile:atomically:", async (self, a) =>
    Number(await write(self, a(0))),
  );
  method("NSData", false, "writeToFile:options:error:", async (self, a) =>
    (await write(self, a(0))) && !(await protectWritten(files, a(0), a(Argument.Second)))
      ? 1
      : files.failure(a(Argument.Third)),
  );
  method("NSData", false, "writeToURL:atomically:", async (self, a) =>
    Number(
      Boolean(a(0)) &&
        Boolean(await send(a(0), "isFileURL")) &&
        (await write(self, await files.sendNumber(a(0), "path"))),
    ),
  );
  method("NSData", false, "writeToURL:options:error:", async (self, a) => {
    const isFile = Boolean(a(0)) && Boolean(await send(a(0), "isFileURL"));
    const path = isFile ? await files.sendNumber(a(0), "path") : 0;
    if (path && (await write(self, path)))
      return protectWritten(files, path, a(Argument.Second)).then((status) => Number(!status));
    if (isFile) return files.failure(a(Argument.Third));
    if (a(Argument.Third))
      host.write(a(Argument.Third), files.makeError(WRITE_UNKNOWN, ERROR_DOMAIN));
    return 0;
  });
}

export function installDataReads(files: HostFiles): void {
  const { host } = files;
  const read = async (path: number, self: number): Promise<number> => {
    const bytes = await files.contents(path);
    if (!bytes) {
      host.destroy(self);
      return 0;
    }
    const pointer = host.heap.alloc(Math.max(1, bytes.length));
    try {
      host.cpu.write(pointer, bytes);
      return host.dataFrom(pointer, bytes.length, self);
    } finally {
      host.heap.free(pointer);
    }
  };
  for (const name of ["ContentsOfFile:", "ContentsOfMappedFile:"]) {
    host.method("NSData", true, `dataWith${name}`, async (cls, a) => {
      const data = await read(a(0), host.alloc(cls));
      return data && host.autorelease(data);
    });
    host.method("NSData", false, `initWith${name}`, (self, a) => read(a(0), self));
  }
  host.method("NSData", true, "dataWithContentsOfFile:options:error:", async (cls, a) => {
    const data = await read(a(0), host.alloc(cls));
    return data ? host.autorelease(data) : files.failure(a(Argument.Third));
  });
  host.method(
    "NSData",
    false,
    "initWithContentsOfFile:options:error:",
    async (self, a) => (await read(a(0), self)) || files.failure(a(Argument.Third)),
  );
}
