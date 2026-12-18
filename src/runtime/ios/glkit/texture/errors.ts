import type { TextureLoaderError } from "../constants";

export type LoaderErrorCode = (typeof TextureLoaderError)[keyof typeof TextureLoaderError];

/** A failed texture load: the GLKTextureLoaderError code and what the OpenGL ES error queue held. */
export class TextureLoadError extends Error {
  constructor(
    readonly code: LoaderErrorCode,
    message: string,
    readonly glError = 0,
  ) {
    super(message);
  }
}
