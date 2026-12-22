import { fileDescriptorFunctions } from "../foundation/core-foundation/file-descriptor-functions";
import type { RunLoopSources } from "../foundation/run-loop-sources";
import { standardHost, type ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { systemServices } from "./system-services";

const GET_STATUS_FLAGS = 3;

/** CFFileDescriptor over the descriptors libc hands out. */
export function installFileDescriptors(
  core: ObjcCore,
  { cf, foundation }: FoundationFrameworks,
  sources: RunLoopSources,
): void {
  const { memory, guest, options } = core;
  const system = systemServices(options);
  const invoke = async (name: string, ...args: number[]): Promise<number> => {
    const call = system.funcs[name];
    if (!call) throw new Error(`Missing libc import ${name}`);
    return Number(await call((index) => args[index] ?? 0));
  };
  const { functions, loopSource } = fileDescriptorFunctions(
    { ...standardHost(core), read: memory.read, callGuest: guest.callGuest },
    {
      sources,
      exists: async (fd) => (await invoke("_fcntl", fd, GET_STATUS_FLAGS)) >= 0,
      device: (fd) => system.device?.(fd),
      close: (fd) => invoke("_close", fd),
    },
  );
  foundation.loopSources.add(loopSource);
  Object.assign(cf.funcs, functions);
}
