import { Argument } from "../../objc/host";
import type { RunLoopSources } from "../../foundation/run-loop-sources";
import type { CFNetworkHost } from "../host";
import { NO_DAEMON, NetObjects, type ServiceFields } from "./objects";
import { buildTxt, parseTxt, type TxtEntries } from "./txt";

type Arguments = (index: number) => number;
type Functions = Record<string, (args: Arguments) => unknown>;
const NO_PORT = -1;
const encoder = new TextEncoder();

/** The Bonjour API with no mDNSResponder: objects hold their fields and every network operation fails. */
export function netServiceFunctions(host: CFNetworkHost, sources: RunLoopSources): Functions {
  const objects = new NetObjects(host, sources);
  const ownedCopy = (text: string): number => host.retain(host.string(text));
  const service = (a: Arguments): ServiceFields | undefined => objects.service(a(Argument.First));
  const invalidate = (a: Arguments) => objects.invalidate(a(Argument.First));
  const createService = (domain: string, type: string, name: string, port: number): number => {
    const strings = [domain, type, name].map(ownedCopy);
    const [ownedDomain = 0, ownedType = 0, ownedName = 0] = strings;
    return objects.create("service", strings, {
      domain: ownedDomain,
      type: ownedType,
      name: ownedName,
      port,
      txt: 0,
    });
  };
  const field = (a: Arguments, key: "domain" | "type" | "name"): number => service(a)?.[key] ?? 0;
  return {
    _CFNetServiceCreate: (a) =>
      a(Argument.Second) && a(Argument.Third) && a(Argument.Fourth)
        ? createService(
            host.text(a(Argument.Second)),
            host.text(a(Argument.Third)),
            host.text(a(Argument.Fourth)),
            a(Argument.Fifth) | 0,
          )
        : 0,
    _CFNetServiceCreateCopy: (a) => {
      const original = objects.service(a(Argument.Second)),
        pointer = original
          ? createService(
              host.text(original.domain),
              host.text(original.type),
              host.text(original.name),
              original.port,
            )
          : 0,
        copy = objects.service(pointer);
      if (copy && original?.txt) copy.txt = host.ownedData(host.dataBytes(original.txt));
      return pointer;
    },
    _CFNetServiceGetDomain: (a) => field(a, "domain"),
    _CFNetServiceGetType: (a) => field(a, "type"),
    _CFNetServiceGetName: (a) => field(a, "name"),
    _CFNetServiceGetPortNumber: (a) => service(a)?.port || NO_PORT,
    _CFNetServiceGetTargetHost: () => 0,
    _CFNetServiceGetAddressing: () => 0,
    _CFNetServiceGetTXTData: (a) => service(a)?.txt ?? 0,
    _CFNetServiceSetTXTData: (a) => {
      const fields = service(a);
      if (!fields || !a(Argument.Second) || objects.get(a(Argument.First))?.active) return 0;
      const old = fields.txt;
      fields.txt = host.ownedData(host.dataBytes(a(Argument.Second)));
      if (old) host.autorelease(old);
      return 1;
    },
    ...txtFunctions(host),
    _CFNetServiceSetClient: async (a) => {
      await objects.setClient(a(Argument.First), a(Argument.Second), a(Argument.Third));
      return 1;
    },
    _CFNetServiceScheduleWithRunLoop: (a) =>
      objects.schedule(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFNetServiceUnscheduleFromRunLoop: (a) =>
      objects.unschedule(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFNetServiceRegisterWithOptions: (a) =>
      objects.begin(a(Argument.First), a(Argument.Third), NO_DAEMON),
    _CFNetServiceResolveWithTimeout: (a) =>
      objects.begin(a(Argument.First), a(Argument.Fourth), NO_DAEMON),
    _CFNetServiceCancel: (a) => {
      objects.cancel(a(Argument.First));
    },
    _CFNetServiceBrowserInvalidate: invalidate,
    _CFNetServiceMonitorInvalidate: invalidate,
    ...browserFunctions(objects),
    ...monitorFunctions(host, objects),
  };
}

function txtFunctions(host: CFNetworkHost): Functions {
  return {
    _CFNetServiceCreateDictionaryWithTXTData: async (a) => {
      const parsed = a(Argument.Second) ? parseTxt(host.dataBytes(a(Argument.Second))) : undefined;
      if (!parsed) return 0;
      const values = [...parsed].map(([key, bytes]) => [key, host.ownedData(bytes)] as const);
      try {
        return await host.ownedObjectDictionary(values);
      } finally {
        for (const [, value] of values) await host.release(value);
      }
    },
    _CFNetServiceCreateTXTDataWithDictionary: async (a) => {
      const entries = a(Argument.Second) ? await txtEntries(host, a(Argument.Second)) : undefined;
      const record = entries && buildTxt(entries);
      return record ? host.ownedData(record) : 0;
    },
  };
}

async function txtEntries(
  host: CFNetworkHost,
  dictionary: number,
): Promise<TxtEntries | undefined> {
  const result: (readonly [string, Uint8Array])[] = [];
  for (const [key, value] of await host.dictionaryEntries(dictionary)) {
    if (!host.isKind(key, "NSString")) return undefined;
    if (host.isKind(value, "NSData")) result.push([host.text(key), host.dataBytes(value)]);
    else if (host.isKind(value, "NSString"))
      result.push([host.text(key), encoder.encode(host.text(value))]);
    else return undefined;
  }
  return result;
}

function browserFunctions(objects: NetObjects): Functions {
  return {
    _CFNetServiceBrowserCreate: async (a) => {
      if (!a(Argument.Second) || !a(Argument.Third)) return 0;
      const browser = objects.create("browser", []);
      await objects.setClient(browser, a(Argument.Second), a(Argument.Third));
      return browser;
    },
    _CFNetServiceBrowserSearchForServices: (a) =>
      a(Argument.Second) && a(Argument.Third)
        ? objects.begin(a(Argument.First), a(Argument.Fourth), NO_DAEMON)
        : 0,
    _CFNetServiceBrowserSearchForDomains: (a) =>
      objects.begin(a(Argument.First), a(Argument.Third), NO_DAEMON),
    _CFNetServiceBrowserStopSearch: (a) => {
      objects.stop(a(Argument.First), a(Argument.Second));
    },
    _CFNetServiceBrowserScheduleWithRunLoop: (a) =>
      objects.schedule(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFNetServiceBrowserUnscheduleFromRunLoop: (a) =>
      objects.unschedule(a(Argument.First), a(Argument.Second), a(Argument.Third)),
  };
}

function monitorFunctions(host: CFNetworkHost, objects: NetObjects): Functions {
  return {
    _CFNetServiceMonitorCreate: async (a) => {
      const target = a(Argument.Second);
      if (!target || !a(Argument.Third) || !a(Argument.Fourth)) return 0;
      const monitor = objects.create("monitor", [host.retain(target)]);
      await objects.setClient(monitor, a(Argument.Third), a(Argument.Fourth));
      return monitor;
    },
    _CFNetServiceMonitorStart: (a) => {
      const entry = objects.get(a(Argument.First));
      if (entry) entry.recordType = a(Argument.Second);
      return objects.begin(a(Argument.First), a(Argument.Third), NO_DAEMON);
    },
    _CFNetServiceMonitorStop: (a) => {
      objects.stop(a(Argument.First), a(Argument.Second));
    },
    _CFNetServiceMonitorScheduleWithRunLoop: (a) =>
      objects.schedule(a(Argument.First), a(Argument.Second), a(Argument.Third)),
    _CFNetServiceMonitorUnscheduleFromRunLoop: (a) =>
      objects.unschedule(a(Argument.First), a(Argument.Second), a(Argument.Third)),
  };
}
