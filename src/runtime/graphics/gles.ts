import type { DiagnosticSink } from "../ios/libc/files/types";
import type { GuestMemory } from "../memory/guest-memory";
import { installFixedFunction } from "./fixed-function/imports";
import type { GraphicsContext } from "./gl-parameters";
import { installBuffers } from "./gles/buffers";
import { GlesContext, type GlesFunction, type GlesHeap, type GlesOptions } from "./gles/context";
import { installFramebuffers } from "./gles/framebuffers";
import { installImageTextures } from "./gles/image-textures";
import { installObjects } from "./gles/objects";
import { installInstancing, withoutDivisors } from "./gles/instancing";
import { installOcclusionQueries } from "./gles/occlusion-queries";
import { installPrograms } from "./gles/programs";
import { installSync } from "./gles/sync";
import { installQueries } from "./gles/queries";
import { installAttributeQueries } from "./gles/attribute-queries";
import { installBufferRanges } from "./gles/buffer-ranges";
import { installDebugExtensions } from "./gles/debug-extensions";
import { installFixedPoint } from "./gles/fixed-point";
import { installShaderQueries } from "./gles/shader-queries";
import { installTextureParameters } from "./gles/texture-parameters";
import { installVertexArrays } from "./gles/vertex-arrays";
import { installStateCalls } from "./gles/state-calls";
import { installTextures } from "./gles/textures";
import { installUniforms } from "./gles/uniforms";
import { drawSquare, installVertex } from "./gles/vertex";

export type { GlesFunction, GlesHeap, GlesOptions };

/** Core and OES names of one entry point that share an implementation. */
const ALIASES = [
  ["GetBufferPointerv", "GetBufferPointervOES"],
  ["UnmapBuffer", "UnmapBufferOES"],
  ["RenderbufferStorageMultisample", "RenderbufferStorageMultisampleAPPLE"],
] as const;
function installAliases(api: Record<string, GlesFunction>): void {
  for (const [alias, original] of ALIASES) {
    const call = api[`_gl${original}`];
    if (call) api[`_gl${alias}`] = call;
  }
}

/** The guest's OpenGL ES 2 imports, backed by one WebGL context. */
export function glesImports(
  cpu: GuestMemory,
  heap: GlesHeap,
  getContext: () => GraphicsContext | null,
  diagnostic?: DiagnosticSink,
  options: GlesOptions = {},
): Record<string, GlesFunction> {
  const host = new GlesContext(cpu, heap, getContext, diagnostic, options);
  installStateCalls(host);
  installQueries(host);
  installObjects(host);
  installBuffers(host);
  installPrograms(host);
  installUniforms(host);
  installVertex(host);
  installTextures(host);
  installFramebuffers(host);
  installImageTextures(host);
  installAttributeQueries(host);
  installBufferRanges(host);
  installDebugExtensions(host);
  installFixedPoint(host);
  installShaderQueries(host);
  installTextureParameters(host);
  installVertexArrays(host);
  installInstancing(host);
  installOcclusionQueries(host);
  installSync(host);
  installAliases(host.api);
  const closeFixedFunction = installFixedFunction({
    api: host.api,
    gl: () => host.gl(),
    currentAPI: host.currentAPI,
    currentContext: host.currentContext,
    boundArray: () => host.array,
    vertexArray: () => host.vertexArray,
    enabledAttributes: () => host.vertex.enabled,
    texture: (unit) => host.textures.unit(unit),
    viewport: () => host.currentViewport(),
    drawSquare: () => withoutDivisors(host, () => drawSquare(host)),
    withoutDivisors: (draw) => withoutDivisors(host, draw),
    read: (pointer, bytes) => cpu.read(pointer, bytes),
    write: (pointer, bytes) => cpu.write(pointer, bytes),
    string: (value) => heap.string(value),
    error: (code) => host.setError(code),
    ...(diagnostic ? { diagnostic } : {}),
  });
  options.onClose?.(closeFixedFunction);
  return host.api;
}
