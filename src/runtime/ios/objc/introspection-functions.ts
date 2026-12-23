import { classInformationImports } from "./class-information";
import { classPairImports } from "./class-pairs";
import type { ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import type { InvocationRuntime } from "./invocation-calls";
import { protocolRegistrationImports } from "./protocol-registration";
import { propertyAttributeImports } from "./property-attributes";
import { propertyListImports } from "./property-lists";
import { protocolMethodImports } from "./protocol-methods";
import { unavailableSecurityImports } from "../security/unavailable";
import { reflectionImports } from "./reflection";
import { runtimeMethodImports } from "./runtime-methods";
import type { GuestFunctions } from "./runtime-functions";

/** The class_*, method_*, protocol_* and Security entry points. */
export function introspectionFunctions(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  invocation: InvocationRuntime,
): GuestFunctions {
  const { memory, registry, root, guest } = core;
  const created = new Set<number>();
  const copyString = (value: string) => guest.heap.string(value);
  return {
    ...reflectionImports({ read: memory.read, cString: invocation.permanentString }),
    ...runtimeMethodImports({
      read: memory.read,
      write: memory.write,
      writeBytes: memory.writeBytes,
      allocate: memory.zero,
      cString: memory.cString,
      permanentString: invocation.permanentString,
      copyString,
      setRegister: (register, value) => guest.cpu.setReg(register, value),
      selector: registry.selector,
      methods: (pointer) => {
        const info = registry.classes.get(pointer);
        return info?.supported ? info.methods : undefined;
      },
      classList: () =>
        [...registry.classes.values()]
          .filter((info) => !info.isMeta && info.supported)
          .map((info) => info.pointer),
      address: (value, name) => root.implementationAddress(value, name),
      typeEncoding: registry.typeEncoding,
      setTypeEncoding: (pointer, name, types) => registry.record(pointer).types.set(name, types),
    }),
    ...classPairImports(memory, registry, created, copyString),
    ...classInformationImports({
      memory,
      registry,
      versions: root.versions,
      created,
      appImage: `/${core.ipa.executablePath ?? ""}`,
      permanentString: invocation.permanentString,
      address: (value, name) => root.implementationAddress(value, name),
    }),
    ...propertyAttributeImports({ memory, copyString }),
    ...propertyListImports({
      read: memory.read,
      write: memory.write,
      allocate: memory.zero,
      cString: memory.cString,
    }),
    ...invocation.protocols.funcs,
    ...protocolRegistrationImports({
      memory,
      registry,
      protocols: invocation.protocols,
      copyString,
    }),
    ...protocolMethodImports({
      read: memory.read,
      write: memory.write,
      cString: memory.cString,
      selector: registry.selector,
    }),
    ...frameworks.security,
    ...unavailableSecurityImports({ write: memory.write }),
  };
}
