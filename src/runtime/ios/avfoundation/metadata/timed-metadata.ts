import { metadataCues } from "../../media/timed-cues";
import type { CuedMedia } from "../../media/timed-cues";
import { doubleBits } from "../../abi/scalars";
import type { HostMethod } from "../../objc/host";
import { secondsTime } from "../time";
import type { AvHost } from "../host";
import { readingContext } from "../reading/context";
import type { ReadingContext } from "../reading/context";
import { Instances, releaseAll } from "../reading/instances";
import type { AvRegistry } from "../state";
import { KeySpace } from "./tags";
import type { Tag } from "./tags";

const TIMED = "MPTimedMetadata";
/** The key spaces of the cue types that Safari gives. */
const CUE_SPACES: Readonly<Record<string, string>> = {
  "org.id3": KeySpace.ID3,
  "com.apple.itunes": KeySpace.iTunes,
  "com.apple.quicktime.mdta": KeySpace.QuickTimeMetadata,
  "com.apple.quicktime.udta": KeySpace.QuickTimeUserData,
};
interface TimedTag {
  readonly tag: Tag;
  readonly seconds: number;
}

const field = (value: object, name: string): unknown => Reflect.get(value, name);
/** The metadata in one of Safari's data cues; undefined for other cues. */
function cueTag(cue: TextTrackCue): TimedTag | undefined {
  const [type, value] = [field(cue, "type"), field(cue, "value")],
    keySpace = typeof type === "string" ? CUE_SPACES[type] : undefined;
  if (!keySpace || typeof value !== "object" || !value) return undefined;
  const [key, data, locale] = [field(value, "key"), field(value, "data"), field(value, "locale")],
    content =
      typeof data === "string" || typeof data === "number"
        ? data
        : data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : undefined;
  if (typeof key !== "string" || content === undefined) return undefined;
  const language = typeof locale === "string" ? locale : undefined;
  return { tag: { keySpace, key, value: content, language }, seconds: cue.startTime };
}
const currentTags = (media: CuedMedia): TimedTag[] =>
  metadataCues(media).flatMap((cue) => cueTag(cue) ?? []);

/** The AVMetadataItem objects for what a stream says right now; zero for nothing. */
export async function timedItems(
  host: AvHost,
  registry: AvRegistry,
  media: CuedMedia,
): Promise<number> {
  const { metadata, maker } = readingContext(host, registry),
    items: number[] = [];
  for (const { tag, seconds } of currentTags(media)) {
    const time = { ...secondsTime(seconds), epoch: 0n };
    items.push(...maker.media.host.items(await metadata.list([tag], time)));
  }
  return items.length ? host.array(items) : 0;
}

/** Objects of MPTimedMetadata: retained parts of the item, and the time. */
interface TimedState {
  readonly key: number;
  readonly value: number;
  readonly keySpace: string;
  readonly all: number;
  readonly seconds: number;
}
const states = new WeakMap<object, Instances<TimedState>>();
function statesOf({ metadata }: ReadingContext): Instances<TimedState> {
  const known = states.get(metadata) ?? new Instances<TimedState>(TIMED);
  states.set(metadata, known);
  return known;
}

/** The MPTimedMetadata objects for what the stream of a movie player says; zero for nothing. */
export function movieMetadata(context: ReadingContext, media: CuedMedia): number {
  const { host, maker } = context,
    { foundation } = maker.media.host,
    found = statesOf(context);
  const objects = currentTags(media).map(({ tag, seconds }) => {
    const { key, value, keySpace, language } = tag,
      all = foundation.property({
        MPMoviePlayerTimedMetadataKeyName: key,
        ...(language ? { MPMoviePlayerTimedMetadataKeyLanguageCode: language } : {}),
      });
    const self = host.alloc(host.classNamed(TIMED));
    found.add(self, {
      key: host.retain(host.string(key)),
      value: host.retain(foundation.property(value)),
      all: host.retain(all),
      keySpace,
      seconds,
    });
    return host.autorelease(self);
  });
  return objects.length ? host.array(objects) : 0;
}

export function installTimedMetadata(context: ReadingContext): void {
  const { host } = context,
    found = statesOf(context);
  const method = (selector: string, implementation: HostMethod) =>
    host.method(TIMED, false, selector, implementation);
  method("key", (self) => found.get(self).key);
  method("keyspace", (self) => host.constant(found.get(self).keySpace));
  method("value", (self) => found.get(self).value);
  method("allMetadata", (self) => found.get(self).all);
  method("timestamp", (self) => doubleBits(found.get(self).seconds));
  method("dealloc", async (self) => {
    const state = found.take(self);
    if (state) await releaseAll(host, [state.key, state.value, state.all]);
    host.destroy(self);
  });
}
