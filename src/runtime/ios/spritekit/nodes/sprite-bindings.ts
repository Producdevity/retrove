import type { HostMethod } from "../../objc/host";
import { floatBits } from "../../abi/scalars";
import { SkClass } from "../constants";
import { float, Properties, type SkHost } from "../host";
import type { TextureMaker } from "../textures/bindings";
import type { TextureStore } from "../textures/store";
import { contentOf, type Box, type NodeState, type SpriteContent } from "./node-state";
import type { NodeStore } from "./store";

const CLASS = SkClass.Sprite;
const SIZE_WORDS = 2;
const RECT_WORDS = 4;
/** The registers of initWithTexture:color:size:. */
const InitArgument = { Texture: 0, Color: 1, Width: 2, Height: 3 } as const;

/** The textures and colors of sprites. */
export class Sprites {
  constructor(
    private readonly host: SkHost,
    private readonly textures: TextureStore,
  ) {}

  /** Shows a texture, whose image loads first so the sprite can be measured and drawn at once. */
  async setTexture(node: NodeState, pointer: number, resize: boolean): Promise<void> {
    const { host, textures } = this,
      content = contentOf(node, "sprite");
    const skin = pointer ? textures.of(pointer) : undefined;
    if (pointer) host.retain(pointer);
    const image = skin && (await textures.load(skin));
    const previous = content.texture;
    content.texture = pointer;
    content.skin = skin;
    if (resize && image) {
      content.width = image.width;
      content.height = image.height;
    }
    if (previous) await host.release(previous);
  }
}

function installInitializers(
  host: SkHost,
  store: NodeStore,
  sprites: Sprites,
  textures: TextureStore,
  maker: TextureMaker,
): void {
  const initialize = (self: number, texture: number, color: number, size: readonly number[]) =>
    host.send(self, "initWithTexture:color:size:", [texture, color, ...size]);
  /** White that leaves the texture as it is. */
  const plain = () => host.color([1, 1, 1, 0]);
  const withTexture = async (self: number, texture: number) => {
    const image = texture ? await textures.load(textures.of(texture)) : { width: 0, height: 0 };
    return initialize(self, texture, plain(), [floatBits(image.width), floatBits(image.height)]);
  };
  const method = (selector: string, implementation: HostMethod) =>
    host.method(CLASS, false, selector, implementation);
  method("initWithTexture:color:size:", async (self, args) => {
    const node = store.of(self),
      content = contentOf(node, "sprite");
    content.width = float(args, InitArgument.Width);
    content.height = float(args, InitArgument.Height);
    if (args(InitArgument.Color)) content.color = host.rgba(args(InitArgument.Color));
    await sprites.setTexture(node, args(InitArgument.Texture), false);
    return self;
  });
  method("initWithTexture:", (self, args) => withTexture(self, args(0)));
  method("initWithImageNamed:", (self, args) => withTexture(self, maker.named(host.text(args(0)))));
  method("initWithColor:size:", (self, args) =>
    initialize(self, 0, args(0), [args(1), args(SIZE_WORDS)]),
  );
  for (const [selector, initializer, words] of [
    ["spriteNodeWithTexture:", "initWithTexture:", 1],
    ["spriteNodeWithImageNamed:", "initWithImageNamed:", 1],
    ["spriteNodeWithColor:size:", "initWithColor:size:", 1 + SIZE_WORDS],
  ] as const)
    host.method(CLASS, true, selector, async (self, args) =>
      host.autorelease(
        await host.object(
          host.alloc(self),
          initializer,
          Array.from({ length: words }, (_, index) => args(index)),
        ),
      ),
    );
  host.method(CLASS, true, "spriteNodeWithTexture:size:", async (self, args) =>
    host.autorelease(
      await host.object(host.alloc(self), "initWithTexture:color:size:", [
        args(0),
        plain(),
        args(1),
        args(SIZE_WORDS),
      ]),
    ),
  );
}

/** SKSpriteNode. */
export function installSprites(
  host: SkHost,
  store: NodeStore,
  sprites: Sprites,
  textures: TextureStore,
  maker: TextureMaker,
): void {
  installInitializers(host, store, sprites, textures, maker);
  const properties = new Properties<SpriteContent>(host, CLASS, (self) =>
    contentOf(store.of(self), "sprite"),
  );
  properties.floats(
    "size",
    SIZE_WORDS,
    (sprite) => [sprite.width, sprite.height],
    (sprite, [width = 0, height = 0]) => {
      sprite.width = width;
      sprite.height = height;
    },
  );
  properties.floats(
    "anchorPoint",
    SIZE_WORDS,
    (sprite) => [sprite.anchorX, sprite.anchorY],
    (sprite, [x = 0, y = 0]) => {
      sprite.anchorX = x;
      sprite.anchorY = y;
    },
  );
  properties.floats(
    "centerRect",
    RECT_WORDS,
    (sprite) => sprite.center,
    (sprite, [x = 0, y = 0, width = 1, height = 1]) => {
      const center: Box = [x, y, width, height];
      sprite.center = center;
    },
  );
  properties.float(
    "colorBlendFactor",
    (sprite) => sprite.blendFactor,
    (sprite, factor) => {
      sprite.blendFactor = factor;
    },
  );
  properties.integer(
    "blendMode",
    (sprite) => sprite.blendMode,
    (sprite, mode) => {
      sprite.blendMode = mode;
    },
  );
  properties.color(
    "color",
    (sprite) => sprite.color,
    (sprite, color) => {
      sprite.color = color;
    },
  );
  properties.method("texture", (self) => contentOf(store.of(self), "sprite").texture);
  properties.method("setTexture:", (self, args) =>
    sprites.setTexture(store.of(self), args(0), false),
  );
}
