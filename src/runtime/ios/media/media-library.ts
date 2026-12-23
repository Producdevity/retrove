import { doubleBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { pointerResult } from "../objc/runtime-types";
import { endWhenShown, type ServiceHost } from "../services/host";
import { ItemKey, PlaylistKey } from "./player-symbols";

const ENTITY = "MPMediaEntity";
const ITEM = "MPMediaItem";
const PLAYLIST = "MPMediaPlaylist";
const COLLECTION = "MPMediaItemCollection";
const LIBRARY = "MPMediaLibrary";
const PICKER = "MPMediaPickerController";
const ARTWORK = "MPMediaItemArtwork";
const PICKER_PARENT = "UIViewController";
/** MPMediaTypeAny. */
const MEDIA_TYPE_ANY = 0xffffffff;
/** The title and persistent ID properties of each MPMediaGrouping, in enum order. */
const GROUPINGS: readonly (readonly [string, string])[] = [
  [ItemKey.Title, ItemKey.PersistentID],
  [ItemKey.AlbumTitle, ItemKey.AlbumPersistentID],
  [ItemKey.Artist, ItemKey.ArtistPersistentID],
  [ItemKey.AlbumArtist, ItemKey.AlbumArtistPersistentID],
  [ItemKey.Composer, ItemKey.ComposerPersistentID],
  [ItemKey.Genre, ItemKey.GenrePersistentID],
  [PlaylistKey.Name, PlaylistKey.PersistentID],
  [ItemKey.PodcastTitle, ItemKey.PodcastPersistentID],
];
const ITEM_FILTERS = new Set<string>([
  ItemKey.PersistentID,
  ItemKey.MediaType,
  ItemKey.Title,
  ItemKey.AlbumTitle,
  ItemKey.Artist,
  ItemKey.AlbumArtist,
  ItemKey.Genre,
  ItemKey.Composer,
  ItemKey.PodcastTitle,
  ItemKey.IsCompilation,
  ItemKey.IsCloudItem,
  ItemKey.AlbumPersistentID,
  ItemKey.ArtistPersistentID,
  ItemKey.AlbumArtistPersistentID,
  ItemKey.GenrePersistentID,
  ItemKey.ComposerPersistentID,
  ItemKey.PodcastPersistentID,
]);
/** Getters of an item the player's library holds; an app's own instance has none of them. */
const ITEM_VALUES = [
  "albumArtist",
  "albumTitle",
  "albumTrackNumber",
  "artist",
  "artwork",
  "composer",
  "discNumber",
  "genre",
  "lastPlayedDate",
  "mediaType",
  "playCount",
  "podcastTitle",
  "rating",
  "releaseDate",
  "skipCount",
  "title",
] as const;
const PLAYLIST_FILTERS = new Set<string>(Object.values(PlaylistKey));

/**
 * The media library. A browser has no music library, so no item or playlist exists and a
 * collection holds only what the app puts in it.
 */
export function installMediaLibrary(host: ServiceHost): void {
  host.hostClass(ENTITY, "NSObject");
  host.method(ENTITY, true, "canFilterByProperty:", () => 0);
  host.method(ENTITY, false, "valueForProperty:", () => 0);
  host.method(ENTITY, false, "persistentID", () => 0);
  // No item has values to hand to the block.
  host.method(ENTITY, false, "enumerateValuesForProperties:usingBlock:", () => undefined);
  host.hostClass(ITEM, ENTITY);
  const grouping = (args: (index: number) => number, column: 0 | 1) =>
    host.string(GROUPINGS[args(Argument.First)]?.[column] ?? "");
  host.method(ITEM, true, "titlePropertyForGroupingType:", (_self, args) => grouping(args, 0));
  host.method(ITEM, true, "persistentIDPropertyForGroupingType:", (_self, args) =>
    grouping(args, 1),
  );
  host.method(ITEM, true, "canFilterByProperty:", (_self, args) =>
    Number(ITEM_FILTERS.has(host.text(args(Argument.First)))),
  );
  for (const name of ITEM_VALUES) host.method(ITEM, false, name, () => 0);
  for (const name of ["playbackDuration", "bookmarkTime"])
    host.method(ITEM, false, name, () => doubleBits(0));
  installCollections(host);
  installArtwork(host);
  installLibrary(host);
  installPicker(host);
}

function installCollections(host: ServiceHost): void {
  host.hostClass(COLLECTION, ENTITY);
  const values = installInstanceValues(host, COLLECTION, { objects: ["items"] });
  const make = async (self: number, items: number) => {
    await values.hold(self, "items", items);
    return self;
  };
  host.method(COLLECTION, false, "initWithItems:", (self, args) =>
    make(self, args(Argument.First)),
  );
  host.method(COLLECTION, true, "collectionWithItems:", async (self, args) =>
    host.autorelease(await make(host.alloc(self), args(Argument.First))),
  );
  host.method(COLLECTION, false, "count", async (self) => {
    const items = values.get(self, "items");
    return items ? pointerResult(await host.send(items, "count")) : 0;
  });
  host.method(COLLECTION, false, "representativeItem", async (self) => {
    const items = values.get(self, "items");
    if (!items || !pointerResult(await host.send(items, "count"))) return 0;
    return pointerResult(await host.send(items, "objectAtIndex:", [0]));
  });
  // A collection's types come from its items, and no item reports one.
  host.method(COLLECTION, false, "mediaTypes", () => 0);
  host.hostClass(PLAYLIST, COLLECTION);
  host.method(PLAYLIST, true, "canFilterByProperty:", (_self, args) =>
    Number(PLAYLIST_FILTERS.has(host.text(args(Argument.First)))),
  );
  for (const name of ["name", "playlistAttributes"]) host.method(PLAYLIST, false, name, () => 0);
}

function installArtwork(host: ServiceHost): void {
  host.hostClass(ARTWORK, "NSObject");
  const values = installInstanceValues(host, ARTWORK, { objects: ["image"] });
  host.method(ARTWORK, false, "initWithImage:", async (self, args) => {
    await values.hold(self, "image", args(Argument.First));
    return self;
  });
  host.method(ARTWORK, false, "imageWithSize:", (self) => values.get(self, "image"));
}

function installLibrary(host: ServiceHost): void {
  host.hostClass(LIBRARY, "NSObject");
  let shared = 0;
  host.method(LIBRARY, true, "defaultMediaLibrary", (self) => (shared ||= host.alloc(self)));
  host.method(LIBRARY, false, "lastModifiedDate", async () =>
    pointerResult(await host.send(host.classNamed("NSDate"), "distantPast")),
  );
  // The library never changes, so there is nothing to generate notifications for.
  for (const name of [
    "beginGeneratingLibraryChangeNotifications",
    "endGeneratingLibraryChangeNotifications",
  ])
    host.method(LIBRARY, false, name, () => undefined);
}

/** Without a library there is nothing to pick, so the picker reports the user cancelling. */
function installPicker(host: ServiceHost): void {
  host.hostClass(PICKER, PICKER_PARENT);
  const values = installInstanceValues(
    host,
    PICKER,
    {
      objects: ["prompt"],
      words: {
        delegate: 0,
        mediaTypes: MEDIA_TYPE_ANY,
        allowsPickingMultipleItems: 0,
        showsCloudItems: 1,
      },
    },
    (self) => host.deallocAs(PICKER_PARENT, self),
  );
  host.method(PICKER, false, "initWithMediaTypes:", (self, args) => {
    values.set(self, "mediaTypes", args(Argument.First));
    return self;
  });
  endWhenShown(host, PICKER, (self) => values.get(self, "delegate"), "mediaPickerDidCancel:");
}
