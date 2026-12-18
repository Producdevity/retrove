import { floatFromBits } from "../abi/scalars";
import type { ObjcCore } from "../objc/core";
import { standardHost } from "../objc/core";
import type { HostResult } from "../objc/host";
import type { StructureRegistrar } from "../objc/registrars";
import { structureSender } from "../objc/structure-send";
import type { ServiceHost } from "../services/host";
import { BOOL_MASK, GlkClass } from "./constants";
import { Gl } from "./gl";

/** What every GLKit class installer shares: the runtime, the GL bridge and typed message helpers. */
export interface GlkHost extends ServiceHost {
  readonly core: ObjcCore;
  readonly gl: Gl;
  /** Registers a method that returns a structure through a hidden pointer. */
  readonly structure: StructureRegistrar;
  classNamed(name: string): number;
  selector(name: string): number;
  /** Sends a message whose result is `words` words of structure. */
  structureOf(self: number, selector: string, args: number[], words: number): Promise<number[]>;
  /** The object a message returns, or nil for non-object results. */
  object(self: number, selector: string, args?: number[]): Promise<number>;
  /** Runs `task` with `context` current, then restores the context that was current. */
  withContext<T>(context: number, task: () => Promise<T>): Promise<T>;
  /** A BOOL-returning message's value. */
  boolean(self: number, selector: string, args?: number[]): Promise<boolean>;
  /** A float-returning message's value. */
  float(self: number, selector: string, args?: number[]): Promise<number>;
}

export function glkHost(core: ObjcCore, service: ServiceHost): GlkHost {
  const { registry } = core;
  const structureOf = structureSender(core);
  const result = (value: HostResult): number => (typeof value === "number" ? value : 0);
  const contextClass = () => registry.names.get(GlkClass.Context) ?? 0;
  const makeCurrent = (context: number) =>
    service.send(contextClass(), "setCurrentContext:", [context]);
  const currentContext = async () => result(await service.send(contextClass(), "currentContext"));
  return {
    ...standardHost(core),
    ...service,
    core,
    structure: registry.method,
    gl: new Gl(core),
    classNamed: (name) => registry.names.get(name) ?? 0,
    selector: registry.selector,
    structureOf,
    object: async (self, selector, args) => result(await service.send(self, selector, args)),
    async withContext(context, task) {
      const previous = await currentContext();
      if (previous !== context) await makeCurrent(context);
      try {
        return await task();
      } finally {
        if (previous !== context) await makeCurrent(previous);
      }
    },
    boolean: async (self, selector, args) =>
      Boolean(result(await service.send(self, selector, args)) & BOOL_MASK),
    float: async (self, selector, args) =>
      floatFromBits(result(await service.send(self, selector, args))),
  };
}
export const classOf = (host: GlkHost, name: keyof typeof GlkClass): number =>
  host.classNamed(GlkClass[name]);
