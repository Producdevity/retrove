import type { LivePicture, TexturePixels } from "../textures/pixels";
import { RenderTarget } from "./targets";

interface Uploaded {
  readonly texture: WebGLTexture;
  smooth: boolean | undefined;
  mipmaps: boolean;
  mipmapped: boolean;
  /** The frame of a live picture that the copy shows. */
  stamp: number | undefined;
}
export type TextureSource = TexturePixels | RenderTarget | undefined;

const powerOfTwo = (value: number) => (value & (value - 1)) === 0;

/** Copies of texture pixels in one WebGL context. */
export class TextureCache {
  readonly #uploaded = new Map<TexturePixels, Uploaded>();
  readonly #white: WebGLTexture;
  constructor(private readonly gl: WebGL2RenderingContext) {
    this.#white = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.#white);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(new Uint32Array([-1]).buffer),
    );
    this.#clamp();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  }
  #clamp(): void {
    const { gl } = this;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  has(pixels: TexturePixels): boolean {
    return this.#uploaded.has(pixels);
  }
  /** Binds a source to the active texture unit. */
  bind(source: TextureSource, smooth: boolean, mipmaps: boolean): void {
    const { gl } = this;
    if (!source) return gl.bindTexture(gl.TEXTURE_2D, this.#white);
    if (source instanceof RenderTarget) return gl.bindTexture(gl.TEXTURE_2D, source.texture);
    const uploaded = this.#uploaded.get(source) ?? this.#upload(source);
    gl.bindTexture(gl.TEXTURE_2D, uploaded.texture);
    if (source.live) this.#refresh(uploaded, source.live);
    if (uploaded.smooth !== smooth || uploaded.mipmaps !== mipmaps)
      this.#filter(uploaded, source, smooth, mipmaps);
  }
  #upload(pixels: TexturePixels): Uploaded {
    const { gl } = this,
      { image } = pixels;
    if (!image) throw new Error("SpriteKit texture pixels are not loaded");
    const { width, height, rgba } = image;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !pixels.premultiplied);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    );
    this.#clamp();
    const uploaded: Uploaded = {
      texture,
      smooth: undefined,
      mipmaps: false,
      mipmapped: false,
      stamp: undefined,
    };
    this.#uploaded.set(pixels, uploaded);
    pixels.onDispose(() => {
      if (this.#uploaded.delete(pixels)) gl.deleteTexture(texture);
    });
    pixels.drop();
    return uploaded;
  }
  #refresh(uploaded: Uploaded, { element, stamp }: LivePicture): void {
    if (uploaded.stamp === stamp) return;
    const { gl } = this;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, element);
    uploaded.stamp = stamp;
  }
  #filter(uploaded: Uploaded, pixels: TexturePixels, smooth: boolean, mipmaps: boolean): void {
    const { gl } = this;
    // SpriteKit makes mipmaps only when both sides are powers of two.
    const usable = mipmaps && powerOfTwo(pixels.width) && powerOfTwo(pixels.height);
    if (usable && !uploaded.mipmapped) {
      gl.generateMipmap(gl.TEXTURE_2D);
      uploaded.mipmapped = true;
    }
    const plain = smooth ? gl.LINEAR : gl.NEAREST;
    const reduced = smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, plain);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, usable ? reduced : plain);
    uploaded.smooth = smooth;
    uploaded.mipmaps = mipmaps;
  }
}
