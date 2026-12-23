import { WORD_BYTES } from "../../abi/scalars";
import { allocatorDenied } from "./allocator";
import { bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Functions = Record<string, CoreFoundationFunction>;
const { First, Second, Third, Fourth } = Argument;
const INPUT = "NSInputStream";
const OUTPUT = "NSOutputStream";
const NETWORK_STREAMS = ["__CFNetworkInputStream", "__CFNetworkOutputStream"] as const;
const ERROR_STATUS = 7;
/** CFStreamErrorDomain. */
const Domain = { Custom: -1, POSIX: 1, MacOSStatus: 2 } as const;
const DOMAINS: ReadonlyMap<string, number> = new Map([
  ["NSPOSIXErrorDomain", Domain.POSIX],
  ["NSOSStatusErrorDomain", Domain.MacOSStatus],
]);
const BOUND_PAIR = "getBoundStreamsWithBufferSize:inputStream:outputStream:";

/** CFReadStream and CFWriteStream, which are NSInputStream and NSOutputStream. */
export function streamFunctions(
  host: CoreFoundationHost,
  adopt: CoreFoundationFunction,
): Functions {
  const tools = bridge(host);
  const create = async (name: string, selector: string, args: number[] = []): Promise<number> =>
    tools.copy(tools.cls(name), selector, args);
  const allowed =
    (build: CoreFoundationFunction): CoreFoundationFunction =>
    (a) =>
      allocatorDenied(host, a(First)) ? 0 : build(a);
  return {
    ...sharedFunctions(host, "Read"),
    ...sharedFunctions(host, "Write"),
    _CFReadStreamRead: (a) => host.send(a(First), "read:maxLength:", [a(Second), a(Third)]),
    _CFReadStreamHasBytesAvailable: (a) => host.send(a(First), "hasBytesAvailable"),
    _CFReadStreamGetBuffer: async (a) => {
      const length = host.zero(WORD_BYTES);
      try {
        const address = await host.send(a(First), "_lendBytes:length:", [a(Second), length]);
        if (a(Third)) host.write(a(Third), host.read(length));
        return address;
      } finally {
        host.heap.free(length);
      }
    },
    _CFWriteStreamWrite: (a) => host.send(a(First), "write:maxLength:", [a(Second), a(Third)]),
    _CFWriteStreamCanAcceptBytes: (a) => host.send(a(First), "hasSpaceAvailable"),
    _CFReadStreamCreateWithFile: allowed((a) => create(INPUT, "inputStreamWithURL:", [a(Second)])),
    _CFWriteStreamCreateWithFile: allowed((a) =>
      create(OUTPUT, "outputStreamWithURL:append:", [a(Second), 0]),
    ),
    _CFReadStreamCreateWithBytesNoCopy: allowed(async (a) => {
      const data = tools.pointer(await adopt(a));
      const stream = await create(INPUT, "inputStreamWithData:", [data]);
      await host.release(data);
      return stream;
    }),
    _CFWriteStreamCreateWithBuffer: allowed((a) =>
      create(OUTPUT, "outputStreamToBuffer:capacity:", [a(Second), a(Third)]),
    ),
    _CFWriteStreamCreateWithAllocatedBuffers: allowed(() => create(OUTPUT, "outputStreamToMemory")),
    _CFStreamCreateBoundPair: async (a) => {
      const outputs = [a(Second), a(Third)] as const;
      await host.send(tools.cls("NSStream"), BOUND_PAIR, [a(Fourth), ...outputs]);
      for (const output of outputs) host.retain(host.read(output));
    },
  };
}

/** The functions both kinds of stream have. */
function sharedFunctions(host: CoreFoundationHost, kind: "Read" | "Write"): Functions {
  const tools = bridge(host);
  const send =
    (selector: string): CoreFoundationFunction =>
    async (a) => {
      await host.send(a(First), selector, [a(Second), a(Third)]);
    };
  const error = async (stream: number) => tools.pointer(await host.send(stream, "streamError"));
  const writeError = async (destination: number, stream: number): Promise<void> => {
    const found = await error(stream);
    const domain = found ? tools.pointer(await host.send(found, "domain")) : 0;
    const known = domain ? (DOMAINS.get(host.text(domain)) ?? Domain.Custom) : 0;
    host.write(destination, known >>> 0);
    host.write(destination + WORD_BYTES, found ? tools.pointer(await host.send(found, "code")) : 0);
  };
  const functions: Functions = {
    // A connection is still being made when the call returns; a file is open or has failed.
    Open: async (a) => {
      if (await host.send(a(First), "streamStatus")) return 0;
      await host.send(a(First), "open");
      const failed = (await host.send(a(First), "streamStatus")) === ERROR_STATUS;
      return Number(!failed || NETWORK_STREAMS.some((name) => host.isKind(a(First), name)));
    },
    Close: async (a) => {
      await host.send(a(First), "close");
    },
    GetStatus: (a) => host.send(a(First), "streamStatus"),
    GetError: (a) => writeError(a(First), a(Second)),
    CopyError: async (a) => tools.owned(await error(a(First))),
    SetClient: (a) =>
      host.send(a(First), "_setCFClientFlags:callback:context:", [a(Second), a(Third), a(Fourth)]),
    ScheduleWithRunLoop: send("scheduleInRunLoop:forMode:"),
    UnscheduleFromRunLoop: send("removeFromRunLoop:forMode:"),
    SetDispatchQueue: async (a) => {
      await host.send(a(First), "_setDispatchQueue:", [a(Second)]);
    },
    CopyDispatchQueue: async (a) => {
      const queue = tools.pointer(await host.send(a(First), "_dispatchQueue"));
      if (queue) host.retainQueue(queue);
      return queue;
    },
    SetProperty: (a) => host.send(a(First), "setProperty:forKey:", [a(Third), a(Second)]),
    CopyProperty: (a) => tools.copy(a(First), "propertyForKey:", [a(Second)]),
  };
  return Object.fromEntries(
    Object.entries(functions).map(([name, run]) => [`_CF${kind}Stream${name}`, run]),
  );
}
