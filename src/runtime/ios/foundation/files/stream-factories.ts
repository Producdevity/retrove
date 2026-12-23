import { Open } from "../../libc/files/constants";
import { Argument } from "../../objc/host";
import type { HostFiles } from "./host-files";
import {
  DataEndpoint,
  FileEndpoint,
  NetworkEndpoint,
  SinkEndpoint,
  type StreamEndpoint,
} from "./stream-endpoints";
import { pipeEndpoints } from "./stream-pipe";
import { BufferSink, MemorySink } from "./stream-sinks";
import { INPUT, NETWORK_INPUT, NETWORK_OUTPUT, OUTPUT, STREAM } from "./stream-methods";
import type { Streams } from "./streams";

const APPEND = Open.WriteOnly | Open.Create | Open.Append;
const TRUNCATE = Open.WriteOnly | Open.Create | Open.Truncate;

const BOUND_PAIR = "getBoundStreamsWithBufferSize:inputStream:outputStream:";

export function installStreamFactories(files: HostFiles, streams: Streams): void {
  installInputFactories(files, streams);
  installOutputFactories(files, streams);
  installPairs(files, streams);
}

/** Streams that only CoreFoundation and CFNetwork make. */
function installPairs(files: HostFiles, streams: Streams): void {
  const { host } = files;
  for (const [name, writes] of [
    [NETWORK_INPUT, false],
    [NETWORK_OUTPUT, true],
  ] as const)
    host.method(name, false, "init", (self) =>
      streams.initialize(self, writes, new NetworkEndpoint(files)),
    );
  host.method(STREAM, true, BOUND_PAIR, (_, args) => {
    const { reads, writes } = pipeEndpoints(files, args(Argument.First));
    for (const [output, name, endpoint] of [
      [args(Argument.Second), INPUT, reads],
      [args(Argument.Third), OUTPUT, writes],
    ] as const)
      host.write(
        output,
        host.autorelease(
          streams.initialize(host.alloc(files.className(name)), name === OUTPUT, endpoint),
        ),
      );
  });
}

/** Streams over a file URL exist only for file URLs; any other URL gives nil, as on iOS. */
function installInputFactories(files: HostFiles, streams: Streams): void {
  const { host } = files;
  const { method } = host;
  const initialize = (self: number, endpoint: StreamEndpoint) =>
    streams.initialize(self, false, endpoint);
  const file = (path: number) => new FileEndpoint(files, path, Open.ReadOnly);
  for (const [initializer, factory, endpoint] of [
    ["initWithFileAtPath:", "inputStreamWithFileAtPath:", file],
    ["initWithData:", "inputStreamWithData:", (data: number) => new DataEndpoint(files, data)],
  ] as const) {
    method(INPUT, false, initializer, (self, args) =>
      initialize(self, endpoint(args(Argument.First))),
    );
    method(INPUT, true, factory, (cls, args) =>
      host.autorelease(initialize(host.alloc(cls), endpoint(args(Argument.First)))),
    );
  }
  const fromUrl = async (self: number, url: number): Promise<number> => {
    const path = await streams.filePath(url);
    if (path) return initialize(self, file(path));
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
  const initialize = (self: number, endpoint: StreamEndpoint) =>
    streams.initialize(self, true, endpoint);
  const toFile = (self: number, path: number, append: number) =>
    initialize(self, new FileEndpoint(files, path, append ? APPEND : TRUNCATE));
  const toMemory = (self: number) => initialize(self, new SinkEndpoint(files, new MemorySink()));
  const toBuffer = (self: number, buffer: number, capacity: number) =>
    initialize(self, new SinkEndpoint(files, new BufferSink(host.cpu, buffer, capacity)));
  const toUrl = async (self: number, url: number, append: number): Promise<number> => {
    const path = await streams.filePath(url);
    if (path) return toFile(self, path, append);
    host.destroy(self);
    return 0;
  };
  method(OUTPUT, false, "initToFileAtPath:append:", (self, args) =>
    toFile(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, true, "outputStreamToFileAtPath:append:", (cls, args) =>
    host.autorelease(toFile(host.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
  method(OUTPUT, false, "initWithURL:append:", (self, args) =>
    toUrl(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, true, "outputStreamWithURL:append:", async (cls, args) =>
    host.autorelease(await toUrl(host.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
  method(OUTPUT, false, "initToMemory", toMemory);
  method(OUTPUT, true, "outputStreamToMemory", (cls) =>
    host.autorelease(toMemory(host.alloc(cls))),
  );
  method(OUTPUT, false, "initToBuffer:capacity:", (self, args) =>
    toBuffer(self, args(Argument.First), args(Argument.Second)),
  );
  method(OUTPUT, true, "outputStreamToBuffer:capacity:", (cls, args) =>
    host.autorelease(toBuffer(host.alloc(cls), args(Argument.First), args(Argument.Second))),
  );
}
