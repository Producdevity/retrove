import { floatBits, floatFromBits } from "../abi/scalars";
import { HostBlocks } from "../foundation/url-session/host-block";
import { Argument, type GuestArguments } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import { floatsMethod, pointArgument } from "../spritekit/host";
import type { Point } from "../uikit/touch/view-data";
import { MapClass, TWICE } from "./constants";
import { floatWords, forgetDestroyed, type MapHost } from "./host";
import type { Renderings } from "./overlay-rendering";
import { coordinate, WORLD, WORLD_RECT, type MapRect } from "./projection";
import { coordinateDoubles, doublesMethod, rectAt, rectDoubles } from "./values";

const { TileOverlay: OVERLAY, Renderer: RENDERER } = MapClass;
const TILE_RENDERER = "MKTileOverlayRenderer";
const TILE_SIDE = 256;
const MAXIMUM_ZOOM = 21;
/** The words of an MKTileOverlayPath, then the result block. */
const PathWord = { X: 0, Y: 1, Z: 2, Scale: 3, End: 4 } as const;
/** drawMapRect:zoomScale:inContext: after the rectangle. */
const SCALE_WORD = 8;
/** Tiles kept for a renderer; the ones drawn longest ago go first. */
const KEPT_TILES = 160;

/** Tiles by path: a retained UIImage, or nil while it loads or after it failed. */
type Tiles = Map<string, number>;
interface Tile {
  readonly key: string;
  readonly path: readonly number[];
  readonly rect: MapRect;
}

/** An app's own tiles: MKTileOverlay loads them and its renderer draws them. */
export function installTiles(host: MapHost, renderings: Renderings): void {
  host.hostClass(OVERLAY, "NSObject");
  const values = installInstanceValues(host, OVERLAY, {
    words: { minimumZ: 0, maximumZ: MAXIMUM_ZOOM, canReplaceMapContent: 0 },
    flags: { geometryFlipped: 0 },
  });
  const sizes = new Map<number, Point>();
  forgetDestroyed(host, sizes);
  const sizeOf = (self: number): Point => sizes.get(self) ?? [TILE_SIDE, TILE_SIDE];
  floatsMethod(host, OVERLAY, false, "tileSize", sizeOf);
  host.method(OVERLAY, false, "setTileSize:", (self, args) => {
    sizes.set(self, pointArgument(args));
  });
  doublesMethod(host, OVERLAY, "boundingMapRect", () => rectDoubles(WORLD_RECT));
  doublesMethod(host, OVERLAY, "coordinate", () =>
    coordinateDoubles(coordinate({ x: WORLD / TWICE, y: WORLD / TWICE })),
  );
  host.method(OVERLAY, false, "intersectsMapRect:", () => 1);
  const { options, memory, guest, registry } = host.core;
  const blocks = new HostBlocks(
    {
      hostGate: options.hostGate,
      heap: { zero: memory.zero, free: (address) => guest.heap.free(address) },
      names: registry.names,
      write: memory.write,
    },
    "MKTileOverlay block",
  );
  installLoading(host, values, blocks);
  new TileRenderers(host, renderings, values, sizeOf, blocks).install();
}

function installLoading(host: MapHost, values: InstanceValues, blocks: HostBlocks): void {
  host.method(OVERLAY, false, "initWithURLTemplate:", async (self, args) => {
    const template = args(Argument.First),
      copy = template ? await host.object(template, "copy") : 0;
    await values.hold(self, "URLTemplate", copy);
    if (copy) await host.release(copy);
    return self;
  });
  host.method(OVERLAY, false, "URLTemplate", (self) => values.get(self, "URLTemplate"));
  host.method(OVERLAY, false, "URLForTilePath:", (self, args) => {
    const template = values.get(self, "URLTemplate");
    if (!template) return 0;
    const address = host
      .text(template)
      .replaceAll("{x}", String(args(PathWord.X)))
      .replaceAll("{y}", String(args(PathWord.Y)))
      .replaceAll("{z}", String(args(PathWord.Z)))
      .replaceAll("{scale}", String(floatFromBits(args(PathWord.Scale))));
    return host.create("NSURL", "URLWithString:", [host.string(address)]);
  });
  host.method(OVERLAY, false, "loadTileAtPath:result:", async (self, args) => {
    const path = pathWords(args),
      url = await host.object(self, "URLForTilePath:", path);
    const result = await host.copyBlock(args(PathWord.End));
    const reply = async (data: number, error: number): Promise<void> => {
      try {
        await host.callBlock(result, [data, error]);
      } finally {
        await host.releaseBlock(result);
      }
    };
    if (!url) {
      await reply(0, 0);
      return;
    }
    const answered = blocks.create(async (a) => {
      blocks.free(answered);
      await reply(a(RESPONSE_DATA), a(RESPONSE_ERROR));
    });
    await host.create("NSURLConnection", "sendAsynchronousRequest:queue:completionHandler:", [
      await host.create("NSURLRequest", "requestWithURL:", [url]),
      await host.create("NSOperationQueue", "mainQueue"),
      answered,
    ]);
  });
}
/** Arguments of a connection's completion handler, after the block and the response. */
const RESPONSE_DATA = 2;
const RESPONSE_ERROR = 3;
const pathWords = (args: GuestArguments): number[] =>
  [PathWord.X, PathWord.Y, PathWord.Z, PathWord.Scale].map((word) => args(word));

class TileRenderers {
  readonly #tiles = new Map<number, Tiles>();
  constructor(
    private readonly host: MapHost,
    private readonly renderings: Renderings,
    private readonly values: InstanceValues,
    private readonly sizeOf: (overlay: number) => Point,
    private readonly blocks: HostBlocks,
  ) {}
  install(): void {
    const { host, renderings } = this;
    host.hostClass(TILE_RENDERER, RENDERER);
    host.method(TILE_RENDERER, false, "initWithTileOverlay:", (self, args) =>
      host.send(self, "initWithOverlay:", [args(Argument.First)]),
    );
    host.method(TILE_RENDERER, false, "reloadData", async (self) => {
      await this.#clear(self);
      await renderings.redraw(self);
    });
    host.method(TILE_RENDERER, false, "drawMapRect:zoomScale:inContext:", (self, args) =>
      this.#draw(self, rectAt(args), floatFromBits(args(SCALE_WORD))),
    );
    host.method(TILE_RENDERER, false, "dealloc", async (self) => {
      await this.#clear(self);
      await host.deallocAs(RENDERER, self);
    });
  }
  async #clear(self: number): Promise<void> {
    const tiles = this.#tiles.get(self);
    this.#tiles.delete(self);
    for (const image of tiles?.values() ?? []) if (image) await this.host.release(image);
  }

  /** The tiles that cover a rectangle at the zoom level nearest to the scale. */
  #covering(overlay: number, rect: MapRect, scale: number): Tile[] {
    const { values, host } = this,
      [side] = this.sizeOf(overlay);
    const zoom = Math.max(0, Math.round(Math.log2((WORLD * scale) / side)));
    if (zoom < values.get(overlay, "minimumZ") || zoom > values.get(overlay, "maximumZ")) return [];
    const count = TWICE ** zoom,
      width = WORLD / count,
      flipped = values.get(overlay, "geometryFlipped") !== 0;
    const last = (end: number): number => Math.min(count, Math.ceil(end / width)) - 1;
    const tiles: Tile[] = [];
    for (let y = Math.max(0, Math.floor(rect.y / width)); y <= last(rect.y + rect.height); y++)
      for (let x = Math.max(0, Math.floor(rect.x / width)); x <= last(rect.x + rect.width); x++) {
        const row = flipped ? count - 1 - y : y;
        tiles.push({
          key: `${zoom}/${x}/${row}`,
          path: [x, row, zoom, floatBits(host.core.late.input().screenScale)],
          rect: { x: x * width, y: y * width, width, height: width },
        });
      }
    return tiles;
  }
  async #draw(self: number, rect: MapRect, scale: number): Promise<void> {
    const { host } = this,
      graphics = host.graphics(),
      { overlay } = this.renderings.get(self);
    if (!graphics) return;
    const tiles: Tiles = this.#tiles.get(self) ?? new Map<string, number>();
    this.#tiles.set(self, tiles);
    for (const { key, path, rect: area } of this.#covering(overlay, rect, scale)) {
      const image = tiles.get(key);
      if (image === undefined) {
        tiles.set(key, 0);
        host.later(() => this.#load(self, overlay, tiles, key, path));
        continue;
      }
      if (!image) continue;
      tiles.delete(key);
      tiles.set(key, image);
      // The corner goes in the transform, which is exact where the floats of a CGRect are not.
      const place = (dx: number, dy: number) =>
        graphics.drawCurrent((canvas) => canvas.translate(dx, dy));
      place(area.x, area.y);
      await host.send(image, "drawInRect:", floatWords(0, 0, area.width, area.height));
      place(-area.x, -area.y);
    }
    await this.#trim(tiles);
  }
  async #trim(tiles: Tiles): Promise<void> {
    for (const [key, image] of tiles) {
      if (tiles.size <= KEPT_TILES) return;
      if (!image) continue;
      tiles.delete(key);
      await this.host.release(image);
    }
  }
  /** Asks the overlay for a tile, and draws the renderer again once it has it. */
  async #load(
    self: number,
    overlay: number,
    tiles: Tiles,
    key: string,
    path: readonly number[],
  ): Promise<void> {
    const { host } = this;
    if (this.#tiles.get(self) !== tiles) return;
    const result = this.blocks.create(async (args) => {
      this.blocks.free(result);
      const data = args(1);
      const image = data ? await host.create("UIImage", "imageWithData:", [data]) : 0;
      if (!image || this.#tiles.get(self) !== tiles || tiles.get(key)) return;
      tiles.set(key, host.retain(image));
      await this.renderings.redraw(self);
    });
    await host.send(overlay, "loadTileAtPath:result:", [...path, result]);
  }
}
