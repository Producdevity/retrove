import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { structureMethod } from "../uikit/host";
import { loaded, trackObjects } from "./asset";
import { hasCharacteristic } from "./characteristics";
import { AvClass, MediaType } from "./constants";
import type { AvHost } from "./host";
import { MEDIA_TYPES } from "./media-types";
import { optional } from "./optional";
import { writeTransform } from "./time";
import type { AvRegistry } from "./state";
import { IDENTITY_TRANSFORM } from "./track-probe";

const EMPTY_LISTS = [
  "availableChapterLocales",
  "chapterMetadataGroupsBestMatchingPreferredLanguages:",
  "chapterMetadataGroupsWithTitleLocale:containingItemsWithCommonKeys:",
  "trackGroups",
] as const;
/** What the file says about itself. */
const METADATA = [
  "commonMetadata",
  "availableMetadataFormats",
  "metadataForFormat:",
  "creationDate",
  "lyrics",
] as const;
/** Metadata that is one object or nil; the rest is lists. */
const SINGLE: ReadonlySet<string> = new Set(["creationDate", "lyrics"]);
const selection = () => import("./selection/selection");

/** The media types the page's own elements can play, which is what assets are played with. */
function playable(host: AvHost, pick: (type: (typeof MEDIA_TYPES)[number]) => string): number {
  const video = host.createSilentVideo();
  try {
    const types = MEDIA_TYPES.filter(({ mime }) => video.surface.canPlayType(mime) !== "");
    return host.array(types.map((type) => host.constant(pick(type))));
  } finally {
    video.dispose();
  }
}

function installUrlAssets(host: AvHost): void {
  host.method(AvClass.UrlAsset, true, "audiovisualMIMETypes", () =>
    playable(host, ({ mime }) => mime),
  );
  host.method(AvClass.UrlAsset, true, "audiovisualTypes", () => playable(host, ({ uti }) => uti));
  host.method(AvClass.UrlAsset, true, "isPlayableExtendedMIMEType:", (_klass, args) => {
    const video = host.createSilentVideo();
    try {
      return Number(video.surface.canPlayType(host.text(args(Argument.First))) !== "");
    } finally {
      video.dispose();
    }
  });
  for (const name of ["resourceLoader", "compatibleTrackForCompositionTrack:"])
    host.method(AvClass.UrlAsset, false, name, () => 0);
}

/** AVAsset properties for metadata and for media selection. */
export function installAssetExtras(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Asset, false, selector, implementation);
  for (const name of EMPTY_LISTS) method(name, () => host.array([]));
  for (const name of METADATA)
    method(name, (self, args) => {
      const pointer = name.endsWith(":") ? args(Argument.First) : 0,
        format = pointer ? host.text(pointer) : "";
      return optional(
        host,
        () => import("./metadata/asset-metadata"),
        ({ assetMetadata }) => assetMetadata(host, registry, self, { name, format }),
        () => (SINGLE.has(name) ? 0 : host.array([])),
      );
    });
  for (const name of ["isCompatibleWithSavedPhotosAlbum", "referenceRestrictions"])
    method(name, () => 0);
  method("cancelLoading", () => undefined);
  method("tracksWithMediaCharacteristic:", async (self, args) => {
    const characteristic = host.text(args(Argument.First));
    const all = await trackObjects(host, registry, self);
    return host.array(
      all.filter((track) => {
        const type = registry.tracks.get(track)?.info.mediaType;
        return type !== undefined && hasCharacteristic(type, characteristic);
      }),
    );
  });
  method("mediaSelectionGroupForMediaCharacteristic:", (self, args) => {
    const characteristic = host.text(args(Argument.First));
    return optional(
      host,
      selection,
      ({ selectionGroup }) => selectionGroup(host, registry, self, characteristic),
      () => 0,
    );
  });
  method("availableMediaCharacteristicsWithMediaSelectionOptions", (self) =>
    optional(
      host,
      selection,
      ({ selectionCharacteristics }) => selectionCharacteristics(host, registry, self),
      () => host.array([]),
    ),
  );
  method("unusedTrackID", async (self) => {
    const info = await loaded(registry.asset(self));
    return Math.max(0, ...(info?.tracks.map((track) => track.id) ?? [])) + 1;
  });
  host.structure(
    AvClass.Asset,
    false,
    "preferredTransform",
    structureMethod(async (self, _args, destination) => {
      const info = await loaded(registry.asset(self));
      const video = info?.tracks.find((track) => track.mediaType === MediaType.Video);
      writeTransform(host, destination, video?.transform ?? IDENTITY_TRANSFORM);
    }),
  );
  installUrlAssets(host);
}
