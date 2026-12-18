import type { ClassRegistry } from "./class-registry";
import type { ClassVersions } from "./class-versions";
import type { GuestAccess } from "./guest-access";
import type { HostMethod } from "./host";
import type { Messenger } from "./messaging";
import { FORWARD_INVOCATION, FORWARDING_TARGET, rootDefault } from "./method-resolution";
import { pointerResult } from "./runtime-types";

const ROOT = "NSObject";
const PROXY = "NSProxy";
const ZONE_BYTES = 4;
const DEFAULT_ZONE = 0;
const COPY_PAIRS = [
  ["copy", "copyWithZone:"],
  ["mutableCopy", "mutableCopyWithZone:"],
] as const;
interface RootMethodsHost {
  readonly memory: GuestAccess;
  readonly registry: ClassRegistry;
  readonly messenger: Messenger;
  readonly versions: ClassVersions;
}
/** The NSObject methods the message-miss path, copying and class setup depend on. */
export function installRootMethods({ memory, registry, messenger, versions }: RootMethodsHost) {
  const { send, resolution } = messenger;
  const root = registry.record(registry.names.get(ROOT) ?? 0).methods;
  const objectSend = async (receiver: number, selector: string, args?: number[]) =>
    pointerResult(await send(receiver, selector, args));
  // Registered directly: registry.method would alias copy to copyWithZone: and recurse.
  for (const [copy, withZone] of COPY_PAIRS) {
    const copier: HostMethod = (self) => send(self, withZone, [DEFAULT_ZONE]);
    root.set(copy, copier);
  }
  const instance = (name: string, implementation: HostMethod) =>
    registry.method(ROOT, false, name, rootDefault(implementation));
  const classMethod = (name: string, implementation: HostMethod) =>
    registry.method(ROOT, true, name, rootDefault(implementation));
  instance(FORWARDING_TARGET, () => 0);
  instance(FORWARD_INVOCATION, async (self, args) => {
    const selector = await objectSend(args(0), "selector");
    return send(self, "doesNotRecognizeSelector:", [selector]);
  });
  instance("isProxy", () => 0);
  instance("debugDescription", (self) => send(self, "description"));
  instance("finalize", () => {});
  let zone = 0;
  instance("zone", () => (zone ||= memory.zero(ZONE_BYTES)));
  for (const [copy, withZone] of COPY_PAIRS) {
    classMethod(withZone, (self) => self);
    classMethod(copy, (self) => self);
  }
  for (const name of ["resolveInstanceMethod:", "resolveClassMethod:"]) classMethod(name, () => 0);
  for (const name of ["initialize", "load"]) classMethod(name, () => {});
  classMethod("instancesRespondToSelector:", (self, args) =>
    resolution.responds(self, memory.cString(args(0)), send).then(Number),
  );
  classMethod("version", (self) => versions.get(self));
  classMethod("setVersion:", (self, args) => versions.set(self, args(0)));
  registry.method(PROXY, false, "isProxy", () => 1);
}
