import { Argument, type FoundationHost, type GuestArguments } from "../objc/host";

export const DataField = { Bytes: 4, Length: 8 } as const;
interface DataHost extends Pick<FoundationHost, "method" | "alloc" | "autorelease"> {
  bytes(pointer: number): number;
  length(pointer: number): number;
  dataClass(): number;
  /** Uses the guest's own buffer, freeing it with the object when asked to. */
  adopt(source: number, length: number, pointer: number, free: boolean): number;
  create(source: number, length: number, pointer: number): number;
  resize(pointer: number, length: number): void;
  read(source: number, length: number): Uint8Array;
  write(pointer: number, offset: number, bytes: Uint8Array): void;
  writeBytes(destination: number, bytes: Uint8Array): void;
}
export function installDataFactories(host: DataHost): void {
  const dataClass = "NSData",
    mutableClass = "NSMutableData";
  host.method(dataClass, true, "data", (cls) => host.autorelease(host.alloc(cls)));
  host.method(dataClass, true, "dataWithBytes:length:", (cls, args) =>
    host.autorelease(host.create(args(Argument.First), args(Argument.Second), host.alloc(cls))),
  );
  host.method(dataClass, true, "dataWithData:", (cls, args) => {
    const source = args(Argument.First);
    return host.autorelease(host.create(host.bytes(source), host.length(source), host.alloc(cls)));
  });
  for (const [name, frees] of [
    ["BytesNoCopy:length:", () => true],
    ["BytesNoCopy:length:freeWhenDone:", (args: GuestArguments) => Boolean(args(Argument.Third))],
  ] as const) {
    const adopt = (pointer: number, args: GuestArguments) =>
      host.adopt(args(Argument.First), args(Argument.Second), pointer, frees(args));
    host.method(dataClass, true, `dataWith${name}`, (cls, args) =>
      host.autorelease(adopt(host.alloc(cls), args)),
    );
    host.method(dataClass, false, `initWith${name}`, adopt);
  }
  installDataRanges(host);
  host.method(mutableClass, false, "initWithLength:", (self, args) => {
    host.resize(self, args(Argument.First));
    return self;
  });
  host.method(mutableClass, false, "initWithCapacity:", (self) => self);
  host.method(mutableClass, false, "appendBytes:length:", (self, args) => {
    const bytes = host.read(args(Argument.First), args(Argument.Second));
    const previous = host.length(self);
    host.resize(self, previous + bytes.length);
    host.write(self, previous, bytes);
  });
}

function installDataRanges(host: DataHost): void {
  const dataClass = "NSData";
  const range = (self: number, location: number, length: number): number => {
    if (location + length > host.length(self)) throw new Error("NSData range outside bounds");
    return host.bytes(self) + location;
  };
  host.method(dataClass, false, "subdataWithRange:", (self, args) => {
    const [location, length] = [args(Argument.First), args(Argument.Second)];
    const source = range(self, location, length);
    return host.autorelease(host.create(source, length, host.alloc(host.dataClass())));
  });
  host.method(dataClass, false, "getBytes:range:", (self, args) => {
    const [location, length] = [args(Argument.Second), args(Argument.Third)];
    host.writeBytes(args(Argument.First), host.read(range(self, location, length), length));
  });
  host.method(dataClass, false, "getBytes:length:", (self, args) => {
    const length = Math.min(args(Argument.Second), host.length(self));
    host.writeBytes(args(Argument.First), host.read(host.bytes(self), length));
  });
  host.method(dataClass, false, "getBytes:", (self, args) =>
    host.writeBytes(args(Argument.First), host.read(host.bytes(self), host.length(self))),
  );
}

interface StringDataHost extends Pick<FoundationHost, "method"> {
  send(pointer: number, selector: string, args: number[]): Promise<number>;
}
export function installStringDataEncoding(host: StringDataHost): void {
  host.method("NSString", false, "dataUsingEncoding:", (self, args) =>
    host.send(self, "dataUsingEncoding:allowLossyConversion:", [args(Argument.First), 0]),
  );
}
