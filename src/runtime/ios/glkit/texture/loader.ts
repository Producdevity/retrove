import { GlkClass, TextureLoaderError } from "../constants";
import type { GlkHost } from "../host";
import { TextureLoadError } from "./errors";
import { installTextureInfo } from "./info";
import { errorObject } from "./loader-errors";
import { SIGNATURES } from "./loader-signatures";
import { readOptions } from "./options";
import { levelCount } from "./prepare";
import { TextureRequests, type TextureRequest } from "./request";
import { uploadTexture } from "./upload";

const CLASS = GlkClass.TextureLoader;
const SHARE_API_ES2 = 2;

/** Loads textures on the current context. */
class TextureLoading {
  readonly #requests: TextureRequests;
  readonly #makeInfo: ReturnType<typeof installTextureInfo>;
  constructor(private readonly host: GlkHost) {
    this.#requests = new TextureRequests(host);
    this.#makeInfo = installTextureInfo(host);
  }
  /** A new GLKTextureInfo (+1) for the texture; throws TextureLoadError. */
  async load(request: TextureRequest, optionsDictionary: number): Promise<number> {
    const options = await readOptions(this.host, optionsDictionary);
    const data = await this.#requests.prepare(request, options);
    const name = await uploadTexture(this.host.gl, data, data.faces[0]?.length ?? 1);
    const levels = levelCount(data);
    return this.#makeInfo({
      name,
      target: data.target,
      width: data.width,
      height: data.height,
      alphaState: data.alphaState,
      textureOrigin: data.origin,
      containsMipmaps: levels > 1,
      mipmapLevelCount: levels,
    });
  }
  /** `load`, but only with a context current, and with load failures returned instead of thrown. */
  async attemptOnCurrent(
    request: TextureRequest,
    options: number,
  ): Promise<number | TextureLoadError> {
    const { host } = this;
    const current = await host.object(host.classNamed(GlkClass.Context), "currentContext");
    if (!current)
      return new TextureLoadError(
        TextureLoaderError.InvalidEAGLContext,
        "Texture loading needs a current EAGLContext",
      );
    return this.attempt(() => this.load(request, options));
  }
  /** Returns the failure for a load that threw one; any other error is a bug and propagates. */
  async attempt<T>(task: () => Promise<T>): Promise<T | TextureLoadError> {
    try {
      return await task();
    } catch (error) {
      if (error instanceof TextureLoadError) return error;
      throw error;
    }
  }
}
function installSynchronous(host: GlkHost, loading: TextureLoading): void {
  for (const signature of SIGNATURES) {
    const errorIndex = signature.options + 1;
    host.method(CLASS, true, `${signature.selector}options:error:`, async (_, args) => {
      const outcome = await loading.attemptOnCurrent(
        signature.request(args),
        args(signature.options),
      );
      if (typeof outcome === "number") return host.autorelease(outcome);
      const error = host.autorelease(await errorObject(host, outcome));
      if (args(errorIndex)) host.write(args(errorIndex), error);
      return 0;
    });
  }
}
function installAsynchronous(
  host: GlkHost,
  loading: TextureLoading,
  contexts: ReadonlyMap<number, number>,
): void {
  for (const signature of SIGNATURES) {
    const queueIndex = signature.options + 1,
      blockIndex = queueIndex + 1;
    host.method(
      CLASS,
      false,
      `${signature.selector}options:queue:completionHandler:`,
      async (self, args) => {
        const request = signature.request(args),
          options = host.retain(args(signature.options)),
          queue = args(queueIndex);
        if (!args(blockIndex)) return;
        const block = await host.copyBlock(args(blockIndex));
        host.later(async () => {
          const context = contexts.get(self) ?? 0;
          const outcome = context
            ? await host.withContext(context, () =>
                loading.attempt(() => loading.load(request, options)),
              )
            : await loading.attemptOnCurrent(request, options);
          const info = typeof outcome === "number" ? outcome : 0;
          const error = typeof outcome === "number" ? 0 : await errorObject(host, outcome);
          await host.core.late.dispatch().enqueue(queue, block, [info, error], async () => {
            await host.release(info);
            await host.release(error);
            await host.release(options);
            await host.releaseBlock(block);
          });
        });
      },
    );
  }
}
/** GLKTextureLoader: decodes images and PVR files into OpenGL ES textures. */
export function installTextureLoader(host: GlkHost): void {
  host.hostClass(CLASS, "NSObject");
  const contexts = new Map<number, number>();
  const loading = new TextureLoading(host);
  installSynchronous(host, loading);
  installAsynchronous(host, loading, contexts);
  host.method(CLASS, false, "initWithSharegroup:", async (self, args) => {
    if (!args(0)) return self;
    const context = await host.object(
      host.alloc(host.classNamed(GlkClass.Context)),
      "initWithAPI:sharegroup:",
      [SHARE_API_ES2, args(0)],
    );
    if (context) contexts.set(self, context);
    return self;
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    const context = contexts.get(self);
    contexts.delete(self);
    if (context) await host.release(context);
    host.destroy(self);
  });
}
