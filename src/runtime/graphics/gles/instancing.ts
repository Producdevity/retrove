import { hasBlit, type GraphicsContext } from "../gl-parameters";
import { signed, words2, words4, words5 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { deviceParameter } from "./device";
import { drawElements, drawVertices, isIndexType } from "./vertex";

const MAX_VERTEX_ATTRIBS = 0x8869;

interface InstancingApi {
  divisor(index: number, divisor: number): void;
  arrays(mode: number, first: number, count: number, instances: number): void;
  elements(mode: number, count: number, type: number, offset: number, instances: number): void;
}
/** Instanced draws: native in WebGL 2, ANGLE_instanced_arrays in WebGL 1. */
function instancingApi(gl: GraphicsContext): InstancingApi | undefined {
  if (hasBlit(gl))
    return {
      divisor: (...args) => gl.vertexAttribDivisor(...args),
      arrays: (...args) => gl.drawArraysInstanced(...args),
      elements: (...args) => gl.drawElementsInstanced(...args),
    };
  const extension = gl.getExtension("ANGLE_instanced_arrays");
  if (!extension) return undefined;
  return {
    divisor: (...args) => extension.vertexAttribDivisorANGLE(...args),
    arrays: (...args) => extension.drawArraysInstancedANGLE(...args),
    elements: (...args) => extension.drawElementsInstancedANGLE(...args),
  };
}

/** EXT_instanced_arrays and EXT_draw_instanced. */
export function installInstancing(host: GlesContext): void {
  const api = (): InstancingApi | undefined => {
    const found = instancingApi(host.gl());
    if (!found) host.setError(Gles.InvalidOperation);
    return found;
  };
  host.bind("VertexAttribDivisorEXT", (a) => {
    const [index, divisor] = words2(a),
      driver = api();
    if (!driver) return undefined;
    if (index >= Number(deviceParameter(host.gl(), host.currentAPI(), MAX_VERTEX_ATTRIBS)))
      return host.setError(Gles.InvalidValue);
    if ((host.vertex.divisors.get(index) ?? 0) === divisor) return undefined;
    if (divisor) host.vertex.divisors.set(index, divisor);
    else host.vertex.divisors.delete(index);
    return driver.divisor(index, divisor);
  });
  host.bind("DrawArraysInstancedEXT", (a) => {
    const [mode, firstWord, countWord, instanceWord] = words4(a),
      first = signed(firstWord),
      count = signed(countWord),
      instances = signed(instanceWord),
      driver = api();
    if (!driver) return undefined;
    if (first < 0 || count < 0 || instances < 0) return host.setError(Gles.InvalidValue);
    return drawVertices(host, { first, count, instances }, () =>
      driver.arrays(mode, first, count, instances),
    );
  });
  host.bind("DrawElementsInstancedEXT", (a) => {
    const [mode, countWord, type, pointer, instanceWord] = words5(a),
      count = signed(countWord),
      instances = signed(instanceWord),
      driver = api();
    if (!driver) return undefined;
    if (count < 0 || instances < 0) return host.setError(Gles.InvalidValue);
    if (!isIndexType(host, type)) return host.setError(Gles.InvalidEnum);
    return drawElements(host, { count, type, pointer, instances }, (offset) =>
      driver.elements(mode, count, type, offset, instances),
    );
  });
}
