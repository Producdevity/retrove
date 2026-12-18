import { floatBits, floatFromBits } from "../abi/scalars";
import type { RGBA } from "../../graphics/core-graphics/colors/model";
import { Argument } from "../objc/host";
import type { ServiceHost } from "../services/host";
import { ImageType } from "./image/drawing-functions";
import { IMAGE_TYPES, PasteboardType } from "./pasteboard-board";

const CLASS = "UIPasteboard";
const PNG = "public.png";
const CHANNELS = 4;

export interface PasteboardObjectHost extends ServiceHost {
  encode(image: number, type: string): Promise<Uint8Array | undefined>;
  /** An autoreleased Foundation copy of a property list. */
  property(value: unknown): number;
  items(pointer: number): number[];
  /** The red, green, blue and alpha of a UIColor. */
  channels(color: number): RGBA;
  /** An autoreleased UIColor. */
  color(channels: RGBA): number;
}

const numberOf = (value: unknown): number => (typeof value === "number" ? value : 0);

/** UIPasteboard's image and color accessors, which keep PNG data and archived channels. */
export function installPasteboardObjects(host: PasteboardObjectHost): void {
  const send = async (target: number, selector: string, args: number[] = []) =>
    numberOf(await host.send(target, selector, args));
  const items = async (self: number): Promise<number[]> => host.items(await send(self, "items"));
  const dictionary = (object: number, type: string) =>
    send(host.classNamed("NSDictionary"), "dictionaryWithObject:forKey:", [
      object,
      host.string(type),
    ]);
  const isData = async (object: number) =>
    Boolean(object) && (await send(object, "isKindOfClass:", [host.classNamed("NSData")])) !== 0;
  const stored = async (item: number, types: readonly string[]): Promise<number> => {
    for (const type of types) {
      const value = await send(item, "objectForKey:", [host.string(type)]);
      if (await isData(value)) return value;
    }
    return 0;
  };
  installImages(host, send, items, stored);
  installColors(host, send, items, stored, dictionary);
}

type Send = (target: number, selector: string, args?: number[]) => Promise<number>;
type Items = (self: number) => Promise<number[]>;
type Stored = (item: number, types: readonly string[]) => Promise<number>;

function installImages(host: PasteboardObjectHost, send: Send, items: Items, stored: Stored): void {
  host.method(CLASS, false, "images", async (self) => {
    const images: number[] = [];
    for (const item of await items(self)) {
      const data = await stored(item, IMAGE_TYPES);
      if (data) images.push(await send(host.classNamed("UIImage"), "imageWithData:", [data]));
    }
    return images.length ? host.array(images) : 0;
  });
  host.method(CLASS, false, "setImages:", async (self, args) => {
    const entries: Record<string, Uint8Array>[] = [];
    for (const image of args(Argument.First) ? host.items(args(Argument.First)) : []) {
      const bytes = await host.encode(image, ImageType.PNG);
      if (bytes) entries.push({ [PNG]: bytes });
    }
    await send(self, "setItems:", [host.property(entries)]);
  });
}

function installColors(
  host: PasteboardObjectHost,
  send: Send,
  items: Items,
  stored: Stored,
  dictionary: (object: number, type: string) => Promise<number>,
): void {
  const archive = async (color: number): Promise<number> => {
    const numbers: number[] = [];
    for (const channel of host.channels(color))
      numbers.push(
        await send(host.classNamed("NSNumber"), "numberWithFloat:", [floatBits(channel)]),
      );
    return send(host.classNamed("NSKeyedArchiver"), "archivedDataWithRootObject:", [
      host.array(numbers),
    ]);
  };
  const restore = async (data: number): Promise<number> => {
    const list = await send(host.classNamed("NSKeyedUnarchiver"), "unarchiveObjectWithData:", [
      data,
    ]);
    if (!list || (await send(list, "count")) !== CHANNELS) return 0;
    const channels: number[] = [];
    for (let index = 0; index < CHANNELS; index++)
      channels.push(
        floatFromBits(await send(await send(list, "objectAtIndex:", [index]), "floatValue")),
      );
    const [red, green, blue, alpha] = channels;
    return red === undefined || green === undefined || blue === undefined || alpha === undefined
      ? 0
      : host.color([red, green, blue, alpha]);
  };
  const colors = async (self: number): Promise<number[]> => {
    const result: number[] = [];
    for (const item of await items(self)) {
      const data = await stored(item, [PasteboardType.Color]),
        color = data ? await restore(data) : 0;
      if (color) result.push(color);
    }
    return result;
  };
  const replace = async (self: number, list: readonly number[]) => {
    const entries: number[] = [];
    for (const color of list)
      entries.push(await dictionary(await archive(color), PasteboardType.Color));
    await send(self, "setItems:", [host.array(entries)]);
  };
  host.method(CLASS, false, "colors", async (self) => {
    const result = await colors(self);
    return result.length ? host.array(result) : 0;
  });
  host.method(CLASS, false, "color", async (self) => (await colors(self))[0] ?? 0);
  host.method(CLASS, false, "setColors:", (self, args) =>
    replace(self, args(Argument.First) ? host.items(args(Argument.First)) : []),
  );
  host.method(CLASS, false, "setColor:", (self, args) =>
    replace(self, args(Argument.First) ? [args(Argument.First)] : []),
  );
}
