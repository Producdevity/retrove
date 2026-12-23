import { Open } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import type { HostFiles } from "./host-files";
import { BufferSink, MemorySink } from "./stream-sinks";
import { INPUT, OUTPUT } from "./stream-methods";
import type { Streams } from "./streams";

const APPEND = Open.WriteOnly | Open.Create | Open.Append;
const TRUNCATE = Open.WriteOnly | Open.Create | Open.Truncate;

export function installStreamFactories(files: HostFiles, streams: Streams): void {
  installInputFactories(files, streams);
  installOutputFactories(files, streams);
}

/** Streams over a file URL exist only for file URLs; any other URL gives nil, as on iOS. */
function installInputFactories(files: HostFiles, streams: Streams): void {
  const { host } = files;
  const { method } = host;
  for (const [initializer, factory, key] of [
    ["initWithFileAtPath:", "inputStreamWithFileAtPath:", "path"],
    ["initWithData:", "inputStreamWithData:", "data"],
  ] as const) {
    method(INPUT, false, initializer, (self, args) =>
      streams.initialize(self, { [key]: args(Argument.First) }),
    );
    method(INPUT, true, factory, (cls, args) =>
      host.autorelease(streams.initialize(host.alloc(cls), { [key]: args(Argument.First) })),
    );
  }
  const fromUrl = async (self: number, url: number): Promise<number> => {
    const path = await streams.filePath(url);
    if (path) return streams.initialize(self, { path });
    host.destroy(self);
    return 0;
  };
  method(INPUT, false, "initWithURL:", (self, args) => fromUrl(self, args(Argument.First)));
  method(INPUT, true, "inputStreamWithURL:", async (cls, args) =>
    host.autorelease(await fromUrl(host.alloc(cls), args(Argument.First))),
  );
}

function installOutputFactories(files: HostFiles, streams: Streams): void {
  const { host } = files;
  const { method } = host;
  const toFlags = (append: number) => (append ? APPEND : TRUNCATE);
  const initialize = (self: number, source: Parameters<Streams["initialize"]>[1]): number =>
    streams.initialize(self, { flags: TRUNCATE, ...source });
  const toBuffer = (self: number, buffer: number, capacity: number) =>
    initialize(self, { sink: new BufferSink(host.cpu, buffer, capacity) });
  const toUrl = async (self: number, url: number, append: number): Promise<number> => {
    const path = await streams.filePath(url);
    if (path) return streams.initialize(self, { path, flags: toFlags(append) });
    host.destroy(self);
    return 0;
  };
  method(OUTPUT, false, "initToFileAtPath:append:", (self, args) =>
    streams.initialize(self, { path: args(Argument.First), flags: toFlags(args(Argument.Second)) }),
  );
  method(OUTPUT, true, "outputStreamToFileAtPath:append:", (cls, args) =>
    host.autorelease(
      streams.initialize(host.alloc(cls), {
        path: args(Argument.First),
        flags: toFlags(args(Argument.Second)),
      }),
    ),
  );
  method(OUTPUT, false, "initWithURL:append:", (self, args) =>
    toUrl(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, true, "outputStreamWithURL:append:", async (cls, args) =>
    host.autorelease(await toUrl(host.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
  method(OUTPUT, false, "initToMemory", (self) => initialize(self, { sink: new MemorySink() }));
  method(OUTPUT, true, "outputStreamToMemory", (cls) =>
    host.autorelease(initialize(host.alloc(cls), { sink: new MemorySink() })),
  );
  method(OUTPUT, false, "initToBuffer:capacity:", (self, args) =>
    toBuffer(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, true, "outputStreamToBuffer:capacity:", (cls, args) =>
    host.autorelease(toBuffer(host.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
}
