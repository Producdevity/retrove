// The guest has no routed BSD network interface. Return the corresponding Darwin
// reachability flags and DNS error; a browser's own network remains independent.
import { Errno } from "../libc/bsd-errno";
import type { GuestImport } from "../libc/guest-imports";
import { isLoopback, reachabilityFunctions, type ReachabilityHost } from "./reachability";
import { captiveNetworkFunctions } from "./system-configuration";

export type { ReachabilityHost } from "./reachability";
const AF_INET = 2;
const AF_INET6 = 30;
const SOCKADDR_FAMILY = 1;
const SOCKADDR_V4_ADDRESS = 4;
const SOCKADDR_V4_BYTES = 16;
const SOCKADDR_V6_BYTES = 28;
const V6_LOOPBACK_OFFSET = 23;
const LOOPBACK_FIRST_OCTET = 127;
const LOOPBACK_ADDRESS = [LOOPBACK_FIRST_OCTET, 0, 0, 1];
const POSIX_ERROR_DOMAIN = 1;
const Argument = { First: 0, Second: 1, Third: 2 } as const;
const ErrorField = { Domain: 0, Code: 4 } as const;

interface HostRecord {
  readonly name: string;
  resolved: boolean;
  addressList?: number;
}

function classOf(names: ReadonlyMap<string, number>, name: string): number {
  const pointer = names.get(name);
  if (pointer === undefined) throw new Error(`Missing host class ${name}`);
  return pointer;
}

function loopbackSockaddr(name: string): Uint8Array {
  const v6 = name.includes(":");
  const bytes = new Uint8Array(v6 ? SOCKADDR_V6_BYTES : SOCKADDR_V4_BYTES);
  bytes[0] = bytes.length;
  bytes[SOCKADDR_FAMILY] = v6 ? AF_INET6 : AF_INET;
  if (v6) bytes[V6_LOOPBACK_OFFSET] = 1;
  else
    bytes.set(
      name === "localhost" ? LOOPBACK_ADDRESS : name.split(".").map(Number),
      SOCKADDR_V4_ADDRESS,
    );
  return bytes;
}

function resolveLoopback(host: ReachabilityHost, record: HostRecord): void {
  if (record.addressList) return;
  const bytes = loopbackSockaddr(record.name);
  const buffer = host.heap.zero(bytes.length);
  try {
    host.cpu.write(buffer, bytes);
    const value = host.dataFrom(buffer, bytes.length);
    record.addressList = host.array([value]);
    void host.release(value);
  } finally {
    host.heap.free(buffer);
  }
}

function hostFunctions(host: ReachabilityHost): Record<string, GuestImport> {
  const { cpu, write } = host;
  const hosts = new Map<number, HostRecord>();
  host.method("CFHost", false, "dealloc", async (pointer) => {
    const state = hosts.get(pointer);
    hosts.delete(pointer);
    if (state?.addressList) await host.release(state.addressList);
    host.destroy(pointer);
  });
  return {
    _CFHostCreateWithName: (a) => {
      if (!a(Argument.Second)) return 0;
      const pointer = host.alloc(classOf(host.names, "CFHost"));
      hosts.set(pointer, { name: host.text(a(Argument.Second)), resolved: false });
      return pointer;
    },
    _CFHostStartInfoResolution: (a) => {
      const record = hosts.get(a(Argument.First)),
        error = a(Argument.Third);
      if (!record) return 0;
      if (a(Argument.Second) === 0 && isLoopback(record.name)) {
        resolveLoopback(host, record);
        record.resolved = true;
        if (error) {
          write(error + ErrorField.Domain, 0);
          write(error + ErrorField.Code, 0);
        }
        return 1;
      }
      if (error) {
        write(error + ErrorField.Domain, POSIX_ERROR_DOMAIN);
        write(error + ErrorField.Code, Errno.HostUnreachable);
      }
      record.resolved = false;
      return 0;
    },
    _CFHostGetAddressing: (a) => {
      const record = hosts.get(a(Argument.First));
      if (a(Argument.Second))
        cpu.write(a(Argument.Second), new Uint8Array([Number(Boolean(record?.resolved))]));
      return record?.resolved ? record.addressList : 0;
    },
  };
}

export function cfNetwork(host: ReachabilityHost): Record<string, GuestImport> {
  host.hostClass("SCNetworkReachability", "NSObject");
  host.hostClass("CFHost", "NSObject");
  return { ...reachabilityFunctions(host), ...captiveNetworkFunctions(), ...hostFunctions(host) };
}
