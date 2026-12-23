import { readString, type GuestMemory } from "../../memory/guest-memory";
import { NETWORK_REACHABILITY_TYPE_ID } from "../abi/type-ids";
import type { GuestHeap, GuestImport } from "../libc/guest-imports";
import type { FoundationHost, GuestArguments } from "../objc/host";
import type { DispatchService } from "../objc/runtime-types";
import { SystemConfigurationErrors, SystemConfigurationStatus } from "./system-configuration";

const LOOPBACK_V4 = /^127\.\d+\.\d+\.\d+$/;
export const REACHABLE_LOCAL_DIRECT = 0x30002;
const AF_INET = 2;
const AF_INET6 = 30;
const SOCKADDR_FAMILY = 1;
const SOCKADDR_V4_ADDRESS = 4;
const SOCKADDR_V6_ADDRESS = 8;
const IPV4_BYTES = 4;
const IPV6_BYTES = 16;
const V6_LOOPBACK_BYTE = 15;
const FAMILY_PROBE_BYTES = 2;
const CLASS = "SCNetworkReachability";
const Argument = { First: 0, Second: 1, Third: 2 } as const;
const Context = { Version: 0, Info: 4, Retain: 8, Release: 12 } as const;

export interface ReachabilityHost {
  readonly cpu: GuestMemory;
  readonly heap: GuestHeap;
  readonly names: ReadonlyMap<string, number>;
  readonly hostClass: FoundationHost["hostClass"];
  readonly method: FoundationHost["method"];
  readonly alloc: FoundationHost["alloc"];
  readonly destroy: FoundationHost["destroy"];
  readonly text: FoundationHost["text"];
  readonly read: (address: number) => number;
  readonly write: (address: number, value: number) => void;
  readonly callGuest: (fn: number, args: number[]) => Promise<number>;
  readonly array: (values: number[]) => number;
  readonly dataFrom: (address: number, length: number) => number;
  readonly release: (pointer: number) => Promise<void>;
  readonly dispatch: () => DispatchService;
  /** A new NSError the caller owns. */
  readonly error: (code: number, domain: string) => number;
}

interface Monitor {
  readonly target: string;
  readonly active: Set<string>;
  callback?: number;
  info?: number;
  release?: number;
  queue?: number;
}

export const isLoopback = (name: string): boolean =>
  name === "localhost" || name === "::1" || name === "[::1]" || LOOPBACK_V4.test(name);

function reachabilityTarget(cpu: GuestMemory, address: number): string | undefined {
  const family = cpu.read(address, FAMILY_PROBE_BYTES)[SOCKADDR_FAMILY];
  if (family === AF_INET)
    return Array.from(cpu.read(address + SOCKADDR_V4_ADDRESS, IPV4_BYTES)).join(".");
  if (family === AF_INET6) {
    const ip = cpu.read(address + SOCKADDR_V6_ADDRESS, IPV6_BYTES);
    return ip[V6_LOOPBACK_BYTE] === 1 && ip.subarray(0, V6_LOOPBACK_BYTE).every((b) => !b)
      ? "::1"
      : "";
  }
  return undefined;
}

const flagsOf = (monitor: Monitor): number =>
  isLoopback(monitor.target) ? REACHABLE_LOCAL_DIRECT : 0;

interface Monitors {
  readonly host: ReachabilityHost;
  readonly all: Map<number, Monitor>;
  readonly invalid: () => 0;
}

async function dropQueue(host: ReachabilityHost, monitor: Monitor): Promise<void> {
  const { queue } = monitor;
  delete monitor.queue;
  if (queue) await host.dispatch().releaseQueue(queue);
}

/** SCNetworkReachabilitySetDispatchQueue: the callback runs on the queue once it is set. */
function setDispatchQueue({ host, all, invalid }: Monitors): GuestImport {
  return async (a) => {
    const target = a(Argument.First),
      record = all.get(target),
      queue = a(Argument.Second);
    if (!record) return invalid();
    if (!queue) {
      if (!record.queue) return invalid();
      await dropQueue(host, record);
      return 1;
    }
    if (record.queue || record.active.size) return invalid();
    const dispatch = host.dispatch();
    dispatch.retainQueue(queue);
    record.queue = queue;
    if (record.callback)
      dispatch.enqueueFunction(queue, record.callback, [target, flagsOf(record), record.info ?? 0]);
    return 1;
  };
}

/** SCNetworkReachabilitySetCallback: a version 0 context whose info is retained. */
function setCallback({ host, all, invalid }: Monitors): GuestImport {
  return async (a) => {
    const record = all.get(a(Argument.First)),
      callback = a(Argument.Second),
      context = a(Argument.Third);
    if (!record || (context && host.read(context + Context.Version) !== 0)) return invalid();
    const info = context ? host.read(context + Context.Info) : 0,
      retainFn = context ? host.read(context + Context.Retain) : 0,
      releaseFn = context ? host.read(context + Context.Release) : 0;
    const newInfo = info && retainFn ? await host.callGuest(retainFn, [info]) : info;
    const { info: oldInfo, release: oldRelease } = record;
    Object.assign(record, { callback, info: newInfo, release: releaseFn });
    if (oldInfo && oldRelease) await host.callGuest(oldRelease, [oldInfo]);
    return 1;
  };
}

/** SCNetworkReachability on a guest whose only routable network is its own loopback. */
export function reachabilityFunctions(host: ReachabilityHost): Record<string, GuestImport> {
  const { cpu, write, callGuest } = host;
  const all = new Map<number, Monitor>();
  const errors = new SystemConfigurationErrors(host.heap, host.error);
  const invalid = (): 0 => {
    errors.set(SystemConfigurationStatus.InvalidArgument);
    return 0;
  };
  const monitors: Monitors = { host, all, invalid };
  const create = (target: string | undefined): number => {
    if (target === undefined) return invalid();
    const pointer = host.alloc(classOf(host.names, CLASS));
    all.set(pointer, { target, active: new Set() });
    return pointer;
  };
  host.method(CLASS, false, "dealloc", async (pointer) => {
    const value = all.get(pointer);
    all.delete(pointer);
    if (value) await dropQueue(host, value);
    if (value?.release && value.info) await callGuest(value.release, [value.info]);
    host.destroy(pointer);
  });
  const key = (a: GuestArguments): string => a(Argument.Second) + "/" + a(Argument.Third);
  const addressTarget = (address: number) =>
    address ? reachabilityTarget(cpu, address) : undefined;
  return {
    ...errors.functions(),
    _SCNetworkReachabilityGetTypeID: () => NETWORK_REACHABILITY_TYPE_ID,
    _SCNetworkReachabilityCreateWithAddress: (a) => create(addressTarget(a(Argument.Second))),
    _SCNetworkReachabilityCreateWithAddressPair: (a) =>
      create(addressTarget(a(Argument.Third)) ?? addressTarget(a(Argument.Second))),
    _SCNetworkReachabilityCreateWithName: (a) =>
      create(a(Argument.Second) ? readString(cpu, a(Argument.Second)) : undefined),
    _SCNetworkReachabilityGetFlags: (a) => {
      const monitor = all.get(a(Argument.First));
      if (!a(Argument.Second) || !monitor) return invalid();
      write(a(Argument.Second), flagsOf(monitor));
      return 1;
    },
    _SCNetworkReachabilitySetCallback: setCallback(monitors),
    _SCNetworkReachabilityScheduleWithRunLoop: (a) => {
      const record = all.get(a(Argument.First));
      if (!record || record.queue || !a(Argument.Second) || !a(Argument.Third)) return invalid();
      record.active.add(key(a));
      return 1;
    },
    _SCNetworkReachabilityUnscheduleFromRunLoop: (a) =>
      Number(all.get(a(Argument.First))?.active.delete(key(a)) || invalid()),
    _SCNetworkReachabilitySetDispatchQueue: setDispatchQueue(monitors),
  };
}

function classOf(names: ReadonlyMap<string, number>, name: string): number {
  const pointer = names.get(name);
  if (pointer === undefined) throw new Error(`Missing host class ${name}`);
  return pointer;
}
