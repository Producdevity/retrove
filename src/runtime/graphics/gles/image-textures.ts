import { WORD_BYTES } from "../../ios/abi/scalars";
import { read32, write32 } from "../../memory/guest-memory";
import { hasBlit, numberParameter, objectParameter } from "../gl-parameters";
import { TEXEL_BYTES } from "../gpu-memory";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { swapRedBlue } from "./pixels";
import { Sized } from "./texture-formats";

/** Imports only the host calls: a texture over pixels in guest memory, and reading it back. */
export const IMAGE_TEXTURE_CALLS = {
  Create: "_glRetroveCreateImageTexture",
  Read: "_glRetroveReadImageTexture",
} as const;
/** Words of the guest block that describes such a texture. A zero address ends the connection. */
export const ImageTextureWord = {
  Pixels: 0,
  BytesPerRow: 1,
  Width: 2,
  Height: 3,
  Format: 4,
  Type: 5,
  /** The address of the state the textures of one image share. */
  Image: 6,
  Count: 7,
} as const;
/** Words of that state: writes finished, writers at work, and whether GL can draw into it. */
export const ImageStateWord = { Revision: 0, Writers: 1, Rendered: 2, Count: 3 } as const;

const Channel = { One: 1, Two: 2, Three: 3, Four: 4 } as const;
const BYTE_CHANNELS = new Map<number, number>([
  [Gles.Alpha, Channel.One],
  [Gles.Luminance, Channel.One],
  [Gles.Red, Channel.One],
  [Gles.LuminanceAlpha, Channel.Two],
  [Gles.Rg, Channel.Two],
  [Gles.Rgb, Channel.Three],
  [Gles.Rgba, Channel.Four],
  [Gles.Bgra, Channel.Four],
]);
const PACKED_FORMATS = new Map<number, number>([
  [Gles.UnsignedShort565, Gles.Rgb],
  [Gles.UnsignedShort4444, Gles.Rgba],
  [Gles.UnsignedShort5551, Gles.Rgba],
]);

/** The bytes one pixel takes in memory, zero for combinations that no image has. */
export function imagePixelBytes(format: number, type: number): number {
  if (type === Gles.UnsignedByte) return BYTE_CHANNELS.get(format) ?? 0;
  return PACKED_FORMATS.get(type) === format ? Uint16Array.BYTES_PER_ELEMENT : 0;
}

interface Layout {
  readonly pixels: number;
  readonly bytesPerRow: number;
  readonly width: number;
  readonly height: number;
  readonly format: number;
  readonly type: number;
  readonly image: number;
}
interface ImageTexture {
  readonly descriptor: number;
  /** The image's revision that the texture shows. */
  revision: number;
  /** Whether the app attached the texture to a framebuffer. */
  rendered: boolean;
}

/** Textures that show pixels in guest memory as they are when a draw samples them. */
export class ImageTextures {
  readonly #textures = new Map<number, ImageTexture>();
  constructor(private readonly host: GlesContext) {}

  /** A new texture for a descriptor, zero when the context cannot sample its format. */
  create(descriptor: number): number {
    const { host } = this,
      gl = host.gl(),
      layout = this.#layout(descriptor);
    if (!imagePixelBytes(layout.format, layout.type)) return 0;
    if ((layout.format === Gles.Red || layout.format === Gles.Rg) && !hasBlit(gl)) return 0;
    const object = gl.createTexture(),
      name = host.handles.texture(object);
    this.#withTexture(object, () => {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.#upload(layout, true);
    });
    const { width, height } = layout;
    host.memory.Texture.set(name, 0, width * height * TEXEL_BYTES);
    const record = host.textures.record(name);
    Object.assign(record, { width, height, format: layout.format, minFilter: gl.LINEAR });
    record.levels.set(0, [width, height]);
    this.#textures.set(name, {
      descriptor,
      revision: this.#state(layout, "Revision"),
      rendered: false,
    });
    return name;
  }
  forget(name: number): void {
    this.#textures.delete(name);
  }
  /** Uploads what the app wrote since the last draw or clear. */
  refresh(): void {
    if (!this.#textures.size) return;
    for (const [name, texture] of this.#textures) {
      const layout = this.#layout(texture.descriptor);
      if (!layout.pixels) continue;
      const revision = this.#state(layout, "Revision");
      // A writer that never unlocks announces no revision, so its texture is read at every draw.
      const stale =
        revision !== texture.revision || (this.#state(layout, "Writers") && this.#isBound(name));
      if (!stale) continue;
      texture.revision = revision;
      this.#withTexture(this.host.handles.getTexture(name), () => this.#upload(layout, false));
    }
  }
  /** Notes that the app attached a texture to a framebuffer. */
  attached(name: number): void {
    const texture = this.#textures.get(name);
    if (!texture) return;
    texture.rendered = true;
    const { pixels, image } = this.#layout(texture.descriptor);
    if (pixels) write32(this.host.cpu, image + ImageStateWord.Rendered * WORD_BYTES, 1);
  }
  /** Copies what GL drew into a texture back to the pixels; false for formats GL cannot return. */
  read(name: number): boolean {
    const texture = this.#textures.get(name);
    if (!texture?.rendered) return false;
    const layout = this.#layout(texture.descriptor),
      { width, height, format, type } = layout;
    // Pixels the app wrote after the last draw are newer than the texture.
    if (texture.revision !== this.#state(layout, "Revision") || this.#state(layout, "Writers"))
      return false;
    if (!layout.pixels || type !== Gles.UnsignedByte) return false;
    if (format !== Gles.Rgba && format !== Gles.Bgra) return false;
    const { host } = this,
      gl = host.gl(),
      previous = objectParameter(gl, gl.FRAMEBUFFER_BINDING, WebGLFramebuffer),
      framebuffer = gl.createFramebuffer(),
      data = new Uint8Array(width * height * TEXEL_BYTES);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const object = host.handles.getTexture(name);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, object, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    if (complete) gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    gl.deleteFramebuffer(framebuffer);
    if (!complete) return false;
    if (format === Gles.Bgra) swapRedBlue(data, width, height, 1);
    const row = width * TEXEL_BYTES;
    for (let y = 0; y < height; y++)
      host.cpu.write(layout.pixels + y * layout.bytesPerRow, data.subarray(y * row, (y + 1) * row));
    return true;
  }
  #layout(descriptor: number): Layout {
    const word = (index: number) => read32(this.host.cpu, descriptor + index * WORD_BYTES);
    return {
      pixels: word(ImageTextureWord.Pixels),
      bytesPerRow: word(ImageTextureWord.BytesPerRow),
      width: word(ImageTextureWord.Width),
      height: word(ImageTextureWord.Height),
      format: word(ImageTextureWord.Format),
      type: word(ImageTextureWord.Type),
      image: word(ImageTextureWord.Image),
    };
  }
  #state({ image }: Layout, word: keyof typeof ImageStateWord): number {
    return read32(this.host.cpu, image + ImageStateWord[word] * WORD_BYTES);
  }
  #isBound(name: number): boolean {
    const { host } = this,
      gl = host.gl(),
      object = host.handles.getTexture(name),
      active = numberParameter(gl, gl.ACTIVE_TEXTURE),
      units = numberParameter(gl, gl.MAX_TEXTURE_IMAGE_UNITS);
    let bound = false;
    for (let unit = 0; unit < units && !bound; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      bound = gl.getParameter(gl.TEXTURE_BINDING_2D) === object;
    }
    gl.activeTexture(active);
    return bound;
  }
  #withTexture(texture: WebGLTexture | null, use: () => void): void {
    const gl = this.host.gl(),
      previous = objectParameter(gl, gl.TEXTURE_BINDING_2D, WebGLTexture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    use();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, this.host.unpackAlign);
    gl.bindTexture(gl.TEXTURE_2D, previous);
  }
  #upload(layout: Layout, first: boolean): void {
    const gl = this.host.gl(),
      { width, height, type } = layout,
      format = layout.format === Gles.Bgra ? Gles.Rgba : layout.format,
      data = this.#pixels(layout);
    if (first)
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat(format), width, height, 0, format, type, data);
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, format, type, data);
  }
  /** The pixels without the padding between rows, in an order WebGL accepts. */
  #pixels({ pixels, bytesPerRow, width, height, format, type }: Layout): Uint8Array | Uint16Array {
    const { cpu } = this.host,
      row = width * imagePixelBytes(format, type),
      data = new Uint8Array(row * height);
    if (row === bytesPerRow) data.set(cpu.read(pixels, row * height));
    else
      for (let y = 0; y < height; y++) data.set(cpu.read(pixels + y * bytesPerRow, row), y * row);
    if (format === Gles.Bgra) swapRedBlue(data, width, height, 1);
    return type === Gles.UnsignedByte ? data : new Uint16Array(data.buffer);
  }
}
/** Only WebGL 2 samples the one- and two-channel formats, and it wants their sized names. */
const internalFormat = (format: number): number =>
  format === Gles.Red ? Sized.R8 : format === Gles.Rg ? Sized.Rg8 : format;

export function installImageTextures(host: GlesContext): void {
  host.api[IMAGE_TEXTURE_CALLS.Create] = (a) => host.images.create(a(0));
  host.api[IMAGE_TEXTURE_CALLS.Read] = (a) => host.images.read(a(0));
}
