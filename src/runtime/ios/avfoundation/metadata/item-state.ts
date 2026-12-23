import { tag } from "../../../audio/files/audio-file-format";
import { fourCode } from "../../media/formats/format-descriptions";
import type { MediaHost } from "../../media/objects/media-host";
import type { Time } from "../../media/time/rational";
import { pointerResult } from "../../objc/runtime-types";
import type { AvHost } from "../host";
import { Instances, releaseAll } from "../reading/instances";
import { INVALID_TIME } from "../time";
import { boxName, plainKey } from "./movie-tags";
import { commonKey, KeySpace } from "./tags";
import type { Tag, TagValue } from "./tags";

export const ITEM = "AVMetadataItem";
export const MUTABLE_ITEM = "AVMutableMetadataItem";
export const NO_TIME: Time = { ...INVALID_TIME, epoch: 0n };
/** Key spaces whose keys of four letters are numbers. */
const CODED: ReadonlySet<string> = new Set([
  KeySpace.iTunes,
  KeySpace.QuickTimeUserData,
  KeySpace.ISOUserData,
]);
const CODE = /^.{4}$/;

/** The objects of an item, retained or zero. */
export const OBJECT_KEYS = ["key", "value", "locale", "extraAttributes"] as const;
export type ItemObjects = Record<(typeof OBJECT_KEYS)[number], number>;
export interface ItemState extends ItemObjects {
  keySpace: string | undefined;
  time: Time;
  duration: Time;
}

/** The AVMetadataItem objects of a runtime. */
export class MetadataItems {
  readonly states = new Instances<ItemState>(ITEM);
  constructor(
    private readonly host: AvHost,
    private readonly media: () => MediaHost,
  ) {}
  /** Gives a new object its state; `from` is copied. */
  start(self: number, from?: ItemState): number {
    const { host } = this;
    if (from) for (const name of OBJECT_KEYS) if (from[name]) host.retain(from[name]);
    return this.states.add(self, {
      keySpace: undefined,
      time: NO_TIME,
      duration: NO_TIME,
      ...{ key: 0, value: 0, locale: 0, extraAttributes: 0 },
      ...from,
    });
  }
  create(name: string, from?: ItemState): number {
    return this.start(this.host.alloc(this.host.classNamed(name)), from);
  }
  /** An array of items for what a file says. */
  async list(tags: readonly Tag[], time: Time = NO_TIME): Promise<number> {
    const items: number[] = [];
    for (const found of tags) items.push(this.host.autorelease(await this.#item(found, time)));
    return this.host.array(items);
  }
  async #item({ keySpace, key, value, language }: Tag, time: Time): Promise<number> {
    const { host } = this,
      { foundation } = this.media(),
      name = language && host.string(language),
      coded = CODED.has(keySpace) && CODE.test(key),
      locale = name
        ? await host.send(host.classNamed("NSLocale"), "localeWithLocaleIdentifier:", [name])
        : 0;
    return this.create(ITEM, {
      keySpace,
      key: coded ? foundation.number(tag(boxName(key))) : host.string(key),
      value: foundation.property(value),
      locale: pointerResult(locale),
      extraAttributes: 0,
      time,
      duration: NO_TIME,
    });
  }
  keyText({ key }: ItemState): string | undefined {
    if (!key) return undefined;
    const media = this.media();
    if (media.isKind(key, "NSString")) return media.text(key);
    const code = media.isKind(key, "NSNumber") ? media.foundation.unbox(key) : undefined;
    return typeof code === "number" ? plainKey(fourCode(code)) : undefined;
  }
  commonKey(state: ItemState): string | undefined {
    const key = this.keyText(state);
    return key && state.keySpace ? commonKey(state.keySpace, key) : undefined;
  }
  /** What an array of items says, for the file it is written to. */
  tags(list: number): Tag[] {
    return (list ? this.media().items(list) : []).flatMap((item) => this.#tag(item) ?? []);
  }
  #tag(self: number): Tag | undefined {
    const state = this.states.find(self),
      key = state && this.keyText(state),
      value = state && this.#plainValue(state.value);
    return state?.keySpace && key && value !== undefined
      ? { keySpace: state.keySpace, key, value }
      : undefined;
  }
  #plainValue(pointer: number): TagValue | undefined {
    if (!pointer) return undefined;
    const media = this.media();
    if (media.isKind(pointer, "NSString")) return media.text(pointer);
    if (!media.isKind(pointer, "NSNumber") && !media.isKind(pointer, "NSData")) return undefined;
    const value = media.foundation.unbox(pointer);
    return typeof value === "bigint" || typeof value === "boolean"
      ? Number(value)
      : typeof value === "number" || value instanceof Uint8Array
        ? value
        : undefined;
  }
  async destroy(self: number): Promise<void> {
    const state = this.states.take(self);
    if (state)
      await releaseAll(
        this.host,
        OBJECT_KEYS.map((name) => state[name]),
      );
    this.host.destroy(self);
  }
}
