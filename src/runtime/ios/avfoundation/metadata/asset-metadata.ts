import type { AvHost } from "../host";
import { readingContext } from "../reading/context";
import type { AvRegistry } from "../state";
import names from "../symbols/metadata-names.json";
import { readTags } from "./read-tags";
import { commonKey, FORMATS } from "./tags";
import type { Tag } from "./tags";

const LYRICS: ReadonlySet<string> = new Set([
  names.AVMetadataiTunesMetadataKey.Lyrics,
  names.AVMetadataID3MetadataKey.UnsynchronizedLyric,
]);
const LISTS: ReadonlySet<string> = new Set([
  "commonMetadata",
  "metadataForFormat:",
  "availableMetadataFormats",
]);
const known = new WeakMap<object, Promise<readonly Tag[]>>();

/** What an asset's file says about it; nothing for media from the network. */
export function assetTags(registry: AvRegistry, asset: number): Promise<readonly Tag[]> {
  const { source } = registry.asset(asset),
    tags =
      known.get(source) ??
      source.file().then(
        (file) => (file ? readTags(file) : []),
        () => [],
      );
  known.set(source, tags);
  return tags;
}

/** The answer to a property of AVAsset that comes from its metadata. */
export async function assetMetadata(
  host: AvHost,
  registry: AvRegistry,
  asset: number,
  property: { readonly name: string; readonly format?: string },
): Promise<number> {
  const tags = await assetTags(registry, asset);
  if (!tags.length) return LISTS.has(property.name) ? host.array([]) : 0;
  const { metadata, maker } = readingContext(host, registry);
  const first = async (matches: (found: Tag) => boolean) => tags.find(matches);
  switch (property.name) {
    case "commonMetadata":
      return metadata.list(tags.filter(({ keySpace, key }) => commonKey(keySpace, key)));
    case "metadataForFormat:":
      return metadata.list(
        tags.filter(({ keySpace }) => FORMATS.get(keySpace) === property.format),
      );
    case "availableMetadataFormats": {
      const formats = new Set(tags.map(({ keySpace }) => FORMATS.get(keySpace) ?? ""));
      return host.array([...formats].map((format) => host.constant(format)));
    }
    case "lyrics": {
      const lyrics = await first(({ key }) => LYRICS.has(key));
      return typeof lyrics?.value === "string" ? host.string(lyrics.value) : 0;
    }
    default: {
      const date = await first(
        ({ keySpace, key }) => commonKey(keySpace, key) === names.AVMetadataCommonKey.CreationDate,
      );
      if (!date) return 0;
      const list = await metadata.list([date]);
      return maker.media.host.items(list)[0] ?? 0;
    }
  }
}
