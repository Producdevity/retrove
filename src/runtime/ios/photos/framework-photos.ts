import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { emptyGetters, idleMethods } from "../frameworks/helpers";
import { Argument } from "../objc/host";
import { replyLater } from "../services/host";
import { ACCESS_DENIED, ERROR_DOMAIN } from "../services/photo-album";

const Class = {
  Asset: "ALAsset",
  Representation: "ALAssetRepresentation",
  Filter: "ALAssetsFilter",
  Group: "ALAssetsGroup",
  Library: "ALAssetsLibrary",
} as const;
/** ALAuthorizationStatusDenied. */
const DENIED = 2;
/** Reads and where their failure block sits. */
const READS: Readonly<Record<string, number>> = {
  "addAssetsGroupAlbumWithName:resultBlock:failureBlock:": Argument.Third,
  "assetForURL:resultBlock:failureBlock:": Argument.Third,
  "enumerateGroupsWithTypes:usingBlock:failureBlock:": Argument.Third,
  "groupForURL:resultBlock:failureBlock:": Argument.Third,
};
/** Writes and where their completion block, which takes a URL and an error, sits. */
const WRITES: Readonly<Record<string, number>> = {
  "writeImageDataToSavedPhotosAlbum:metadata:completionBlock:": Argument.Third,
  "writeImageToSavedPhotosAlbum:metadata:completionBlock:": Argument.Third,
  "writeImageToSavedPhotosAlbum:orientation:completionBlock:": Argument.Third,
  "writeVideoAtPathToSavedPhotosAlbum:completionBlock:": Argument.Second,
};
const SYMBOLS = `ALAssetLibraryDeletedAssetGroupsKey ALAssetLibraryInsertedAssetGroupsKey
  ALAssetLibraryUpdatedAssetGroupsKey ALAssetLibraryUpdatedAssetsKey ALAssetPropertyAssetURL
  ALAssetPropertyDate ALAssetPropertyDuration ALAssetPropertyLocation ALAssetPropertyOrientation
  ALAssetPropertyRepresentations ALAssetPropertyType ALAssetPropertyURLs ALAssetTypePhoto
  ALAssetTypeUnknown ALAssetTypeVideo ALAssetsGroupPropertyName ALAssetsGroupPropertyPersistentID
  ALAssetsGroupPropertyType ALAssetsGroupPropertyURL ALAssetsLibraryChangedNotification
  ALErrorInvalidProperty ${ERROR_DOMAIN}`;

/** AssetsLibrary with access to the photos denied, as the photo album functions report it. */
export function install({ service: host }: FrameworkHost): FrameworkExports {
  for (const name of Object.values(Class)) host.hostClass(name, "NSObject");
  const { Library, Filter } = Class;
  const denied = (): number => host.error(ACCESS_DENIED, ERROR_DOMAIN);
  host.method(Library, true, "authorizationStatus", () => DENIED);
  host.method(Library, true, "disableSharedPhotoStreamsSupport", () => undefined);
  host.method(Library, false, "videoAtPathIsCompatibleWithSavedPhotosAlbum:", () => 0);
  for (const [selector, block] of Object.entries(READS))
    host.method(Library, false, selector, (_self, args) =>
      replyLater(host, args(block), () => [denied()]),
    );
  for (const [selector, block] of Object.entries(WRITES))
    host.method(Library, false, selector, (_self, args) =>
      replyLater(host, args(block), () => [0, denied()]),
    );
  for (const selector of ["allAssets", "allPhotos", "allVideos"])
    host.method(Filter, true, selector, () =>
      host.autorelease(host.alloc(host.classNamed(Filter))),
    );
  emptyGetters(
    host,
    Class.Asset,
    "aspectRatioThumbnail defaultRepresentation isEditable originalAsset representationForUTI: thumbnail valueForProperty:",
  );
  emptyGetters(
    host,
    Class.Group,
    "addAsset: isEditable numberOfAssets posterImage valueForProperty:",
  );
  idleMethods(host, Class.Group, "setAssetsFilter:");
  return { strings: new Map(selfNamed(SYMBOLS)) };
}
