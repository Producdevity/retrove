import { Argument } from "../../objc/host";
import { ErrorDomain } from "../host/constants";
import { modeName } from "../run-loop-modes";
import type { HostFiles } from "./host-files";
import { installStreamFactories } from "./stream-factories";
import { Status, Streams } from "./streams";

const STREAM = "NSStream";
export const INPUT = "NSInputStream";
export const OUTPUT = "NSOutputStream";

export function installFileStreams(files: HostFiles): void {
  const { host } = files;
  const { method } = host;
  const streams = new Streams(files);
  host.addLoopSource(streams);
  host.hostClass(STREAM, "NSObject");
  host.hostClass(INPUT, STREAM);
  host.hostClass(OUTPUT, STREAM);
  installStreamLifecycle(files, streams);
  installStreamFactories(files, streams);
  method(INPUT, false, "read:maxLength:", (self, args) =>
    streams.read(self, args(Argument.First), args(Argument.Second)),
  );
  // Streams are read through a private copy, so no internal buffer can be lent out.
  method(INPUT, false, "getBuffer:length:", (_self, args) => {
    if (args(Argument.Second)) host.write(args(Argument.Second), 0);
    return 0;
  });
  method(OUTPUT, false, "write:maxLength:", (self, args) =>
    streams.write(self, args(Argument.First), args(Argument.Second)),
  );
  method(INPUT, false, "hasBytesAvailable", (self) =>
    Number(streams.get(self).status === Status.Open),
  );
  method(OUTPUT, false, "hasSpaceAvailable", (self) => Number(streams.hasSpace(self)));
}

function installStreamLifecycle(files: HostFiles, streams: Streams): void {
  const { method } = files.host;
  method(STREAM, false, "open", (self) => streams.open(self));
  method(STREAM, false, "close", (self) => streams.close(self));
  method(STREAM, false, "streamStatus", (self) => streams.get(self).status);
  method(STREAM, false, "streamError", (self) => {
    const { status, errno } = streams.get(self);
    return status === Status.Error ? files.makeError(errno, ErrorDomain.POSIX) : 0;
  });
  method(STREAM, false, "delegate", (self) => streams.get(self).delegate);
  method(STREAM, false, "setDelegate:", (self, args) =>
    streams.setDelegate(self, args(Argument.First)),
  );
  method(STREAM, false, "scheduleInRunLoop:forMode:", (self, args) =>
    streams.schedule(self, args(Argument.First), modeName(files.host, args(Argument.Second))),
  );
  method(STREAM, false, "removeFromRunLoop:forMode:", (self, args) =>
    streams.unschedule(self, args(Argument.First), modeName(files.host, args(Argument.Second))),
  );
  method(STREAM, false, "propertyForKey:", (self, args) =>
    streams.property(self, args(Argument.First)),
  );
  method(STREAM, false, "setProperty:forKey:", (self, args) =>
    streams.setProperty(self, args(Argument.First), args(Argument.Second)),
  );
  method(STREAM, false, "dealloc", (self) => streams.destroy(self));
}
