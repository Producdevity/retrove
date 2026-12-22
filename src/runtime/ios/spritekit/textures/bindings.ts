import type { GuestArguments, HostMethod } from "../../objc/host";
import { SkClass } from "../constants";
import { flag, float, floatsMethod, Properties, type SkHost } from "../host";
import type { Box } from "../nodes/node-state";
import { replyLater } from "../../services/host";
import { WHOLE_FRAME } from "./frame";
import type { TextureImage } from "./library";
import { TexturePixels } from "./pixels";
import { pixelRect, type TextureOrigin, type TextureState, type TextureStore } from "./store";

const CLASS = SkClass.Texture;
const RECT_WORDS = 4;
const CHANNELS = 4;
const SIZE_WORDS = 2;
/** After an object and a CGSize. */
const DataArgument = { Third: 3, Fourth: 4 } as const;

/** An image made from pixels the app supplied, whose size in points is its size in pixels. */
export function pixelImage(pixels: TexturePixels, scale = 1): TextureImage {
  return {
    pixels,
    frame: WHOLE_FRAME,
    width: pixels.width / scale,
    height: pixels.height / scale,
  };
}
/** SKTexture's class methods, which return autoreleased textures. */
export class TextureMaker {
  constructor(
    private readonly host: SkHost,
    private readonly textures: TextureStore,
  ) {}
  make(
    resolve: () => Promise<TextureImage>,
    origin: TextureOrigin,
    self = this.host.classNamed(CLASS),
  ): [number, TextureState] {
    const pointer = this.host.alloc(self);
    const texture = this.textures.attach(pointer, resolve, origin);
    return [this.host.autorelease(pointer), texture];
  }
  named(name: string, self?: number): number {
    return this.make(() => this.textures.library.named(name), { name }, self)[0];
  }
  /** A texture of pixels that exist already. */
  of(pixels: TexturePixels, scale: number, self?: number): number {
    return this.make(async () => pixelImage(pixels, scale), {}, self)[0];
  }
}

type Create = (selector: string, make: HostMethod) => void;

/** Textures of raw RGBA rows, which start at the bottom unless they are flipped. */
function installDataFactories(host: SkHost, maker: TextureMaker, create: Create): void {
  const make = async (
    self: number,
    args: GuestArguments,
    { flipped = false, rowLength = 0 } = {},
  ): Promise<number> => {
    const width = Math.round(float(args, 1)),
      height = Math.round(float(args, SIZE_WORDS)),
      stride = rowLength || width * CHANNELS;
    const address = await host.object(args(0), "bytes"),
      length = await host.object(args(0), "length");
    if (width <= 0 || height <= 0 || length < stride * (height - 1) + width * CHANNELS)
      return host.invalid("The texture data does not fit the texture's size");
    const rgba = new Uint8ClampedArray(width * height * CHANNELS);
    for (let row = 0; row < height; row++)
      rgba.set(
        host.core.memory.bytes(address + row * stride, width * CHANNELS),
        (flipped ? row : height - 1 - row) * width * CHANNELS,
      );
    return maker.of(TexturePixels.of({ width, height, rgba }, true), 1, self);
  };
  create("textureWithData:size:", (self, args) => make(self, args));
  create("textureWithData:size:flipped:", (self, args) =>
    make(self, args, { flipped: flag(args, DataArgument.Third) }),
  );
  create("textureWithData:size:rowLength:alignment:", (self, args) => {
    if (args(DataArgument.Fourth))
      throw new Error("SpriteKit texture data with gaps between pixels is not supported");
    return make(self, args, { rowLength: args(DataArgument.Third) });
  });
}

function installFactories(host: SkHost, textures: TextureStore, maker: TextureMaker): void {
  const create: Create = (selector, make) => host.method(CLASS, true, selector, make);
  create("textureWithImageNamed:", (self, args) => maker.named(host.text(args(0)), self));
  create("textureWithRect:inTexture:", (self, args) => {
    const rect: Box = [
      float(args, 0),
      float(args, 1),
      float(args, SIZE_WORDS),
      float(args, SIZE_WORDS + 1),
    ];
    const pointer = args(RECT_WORDS),
      source = textures.of(pointer);
    const origin = { ...source.origin, rect };
    const [part, state] = maker.make(() => textures.part(source, rect), origin, self);
    state.source = host.retain(pointer);
    state.filtering = source.filtering;
    state.original = source.original ?? source;
    return part;
  });
  create("textureWithCGImage:", (self, args) => {
    const image = host.graphics().pixels(args(0));
    if (!image) return host.invalid("textureWithCGImage: needs a CGImage");
    const { width, height, rgba } = image;
    return maker.of(TexturePixels.of({ width, height, rgba: rgba.slice() }), 1, self);
  });
  create("textureWithImage:", async (self, args) => {
    const image = args(0);
    const graphics = host.graphics(),
      source = await host.object(image, "CGImage"),
      pixels = source ? graphics.pixels(source) : undefined;
    if (!pixels) return host.invalid("textureWithImage: needs a UIImage with pixels");
    const { width, height, rgba } = pixels;
    const [points] = host.core.late.input().images.size(image);
    const copy = TexturePixels.of({ width, height, rgba: rgba.slice() });
    return maker.of(copy, points > 0 ? width / points : 1, self);
  });
  installDataFactories(host, maker, create);
  create("preloadTextures:withCompletionHandler:", async (_, args) => {
    const states = host.items(args(0)).map((pointer) => textures.of(pointer));
    await preload(host, textures, states, args(1));
  });
}

/** Loads textures, then calls a completion block on a later turn of the run loop. */
export async function preload(
  host: SkHost,
  textures: TextureStore,
  states: readonly TextureState[],
  completion: number,
): Promise<void> {
  await Promise.all(states.map((texture) => textures.load(texture)));
  await replyLater(host, completion, () => []);
}

/** SKTexture. */
export function installTextures(host: SkHost, textures: TextureStore, maker: TextureMaker): void {
  installFactories(host, textures, maker);
  const properties = new Properties<TextureState>(host, CLASS, (self) => textures.of(self));
  properties.integer(
    "filteringMode",
    (texture) => texture.filtering,
    (texture, mode) => {
      texture.filtering = mode;
    },
  );
  properties.flag(
    "usesMipmaps",
    (texture) => texture.mipmaps,
    (texture, mipmaps) => {
      texture.mipmaps = mipmaps;
    },
  );
  floatsMethod(host, CLASS, false, "size", async (self) => {
    const { width, height } = await textures.load(textures.of(self));
    return [width, height];
  });
  floatsMethod(host, CLASS, false, "textureRect", async (self) =>
    pixelRect((await textures.load(textures.of(self))).frame),
  );
  host.method(CLASS, false, "preloadWithCompletionHandler:", (self, args) =>
    preload(host, textures, [textures.of(self)], args(0)),
  );
  host.method(CLASS, false, "copyWithZone:", (self) => host.retain(self));
  host.method(CLASS, false, "dealloc", async (self) => {
    const source = textures.forget(self);
    if (source) await host.release(source);
    await host.deallocAs("NSObject", self);
  });
}
