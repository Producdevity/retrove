import { WORD_BYTES } from "../../ios/abi/scalars";
import { read32, write32 } from "../../memory/guest-memory";
import { hasBlit, type GraphicsContext } from "../gl-parameters";
import { signed, words2 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { HandleKind, type VertexArrayObject } from "./handles";
import { newVertexState, type VertexState } from "./vertex-state";

interface VertexArrayApi {
  create(): VertexArrayObject | null;
  bind(object: VertexArrayObject | null): void;
  destroy(object: VertexArrayObject): void;
}

/** Vertex array objects: native in WebGL 2, OES_vertex_array_object in WebGL 1. */
export function vertexArrayApi(gl: GraphicsContext): VertexArrayApi | undefined {
  if (hasBlit(gl))
    return {
      create: () => gl.createVertexArray(),
      bind: (object) => gl.bindVertexArray(object),
      destroy: (object) => gl.deleteVertexArray(object),
    };
  const extension = gl.getExtension("OES_vertex_array_object");
  if (!extension) return undefined;
  return {
    create: () => extension.createVertexArrayOES(),
    bind: (object) => extension.bindVertexArrayOES(object),
    destroy: (object) => extension.deleteVertexArrayOES(object),
  };
}

interface Saved extends Pick<VertexState, "clientArrays" | "enabled" | "divisors"> {
  elements: number;
}
const freshState = (): Saved => ({ elements: 0, ...newVertexState() });

/**
 * Each vertex array object owns its element buffer binding and, here, the client-memory arrays
 * and enable flags the host stages at draw time; binding one swaps all of them.
 */
export function installVertexArrays(host: GlesContext): void {
  const saved = new Map<number, Saved>([[0, freshState()]]);
  const api = (): VertexArrayApi | undefined => {
    const found = vertexArrayApi(host.gl());
    if (!found) host.setError(Gles.InvalidOperation);
    return found;
  };
  const select = (name: number, driver: VertexArrayApi): void => {
    if (name === host.vertexArray) return;
    saved.set(host.vertexArray, {
      elements: host.elements,
      clientArrays: host.vertex.clientArrays,
      divisors: host.vertex.divisors,
      enabled: host.vertex.enabled,
    });
    const next = saved.get(name) ?? freshState();
    driver.bind(name ? host.handles.getVertexArray(name) : null);
    host.elements = next.elements;
    host.vertex.clientArrays = next.clientArrays;
    host.vertex.enabled = next.enabled;
    host.vertex.divisors = next.divisors;
    host.vertexArray = name;
    host.shadow?.forget();
  };
  const bindings: Record<string, (a: (n: number) => number) => unknown> = {
    GenVertexArrays: (a) => {
      const [count, pointer] = words2(a);
      const driver = api();
      if (signed(count) < 0) return host.setError(Gles.InvalidValue);
      if (!driver) return undefined;
      for (let index = 0; index < signed(count); index++) {
        const name = host.handles.vertexArray(driver.create());
        saved.set(name, freshState());
        write32(host.cpu, pointer + index * WORD_BYTES, name);
      }
      return undefined;
    },
    BindVertexArray: (a) => {
      const driver = api();
      if (!driver) return;
      if (a(0) && !host.handles.is(a(0), HandleKind.VertexArray))
        host.setError(Gles.InvalidOperation);
      else select(a(0), driver);
    },
    DeleteVertexArrays: (a) => {
      const [count, pointer] = words2(a);
      const driver = api();
      if (signed(count) < 0) return host.setError(Gles.InvalidValue);
      if (!driver) return undefined;
      for (let index = 0; index < signed(count); index++) {
        const name = read32(host.cpu, pointer + index * WORD_BYTES);
        if (!host.handles.is(name, HandleKind.VertexArray)) continue;
        if (name === host.vertexArray) select(0, driver);
        const object = host.handles.getVertexArray(name);
        if (object) driver.destroy(object);
        for (const array of saved.get(name)?.clientArrays.values() ?? [])
          if (array.staging) host.gl().deleteBuffer(array.staging);
        saved.delete(name);
        host.handles.remove(name, HandleKind.VertexArray);
      }
      return undefined;
    },
    IsVertexArray: (a) => Number(host.handles.is(a(0), HandleKind.VertexArray)),
  };
  for (const [name, call] of Object.entries(bindings)) {
    host.bind(name, call);
    host.bind(name + "OES", call);
  }
}
