import { TextureLoaderSymbol } from "../glkit/constants";
import { GameKitSymbols } from "../gamekit/constants";
import { AUTHENTICATION_CHANGED } from "../gamekit/offline";
import { ColorSymbols } from "../../graphics/core-graphics/colors/bindings";
import { CFNetworkStrings } from "../cfnetwork/bindings";
import { SystemConfigurationStrings } from "../cfnetwork/system-configuration";
import { KeyValueSymbols } from "./key-value-delivery";
import { BundleKey } from "../foundation/bundle";
import { CLOUD_STORE_CHANGED } from "../foundation/cloud-store";
import { DEFAULTS_CHANGED } from "../foundation/user-defaults";
import { UrlResourceKeys } from "../foundation/files/url-values";
import { FoundationErrorSymbol } from "../foundation/errors";
import { ExceptionSymbols } from "../foundation/exceptions";
import { PreferencesSymbol } from "../foundation/core-foundation/preferences-functions";
import { formatterSymbols } from "../foundation/core-foundation/formatter-keys";
import { LocaleKey, LocaleSymbols } from "../foundation/locale-components";
import { CookieProperty } from "../foundation/networking/cookies";
import { AuthenticationMethod, ProtectionSpaceType } from "../foundation/networking/credentials";
import { XML_ERROR_DOMAIN } from "../foundation/xml/types";
import { TIME_KEYS } from "../media/time/dictionaries";
import { CoreMediaSymbols } from "../media/core-media-symbols";
import { CoreVideoSymbols } from "../media/core-video-symbols";
import { AudioSessionSymbols } from "../media/audio-session-symbols";
import { AvFoundationSymbols } from "../avfoundation/constants";
import { MovieNotification, MovieUserInfo } from "../media/movie-playback";
import { MusicPlayerSymbols } from "../media/music-player";
import { MediaPlayerSymbols } from "../media/player-symbols";
import { SecuritySymbols } from "../security/constants";
import { StoreKitSymbols } from "../storekit/constants";
import { AccountSymbols } from "../services/accounts";
import { AddressBookSymbols } from "../services/address-book";
import { LocationSymbols } from "../services/core-location";
import { MotionSymbols } from "../services/core-motion";
import { TelephonySymbols } from "../services/core-telephony";
import { SocialSymbols } from "../services/social";
import { EventSymbols } from "../services/event-kit";
import { ActivitySymbols } from "../services/activity-view";
import { AdSymbols } from "../services/iad";
import { UniformTypeSymbols } from "../services/uniform-types";
import { AnimationSymbols } from "../uikit/animation/animation-state";
import { CoreAnimationSymbols } from "../uikit/animation/core-animation-symbols";
import { TimingSymbols } from "../uikit/animation/timing-functions";
import { CoreTextSymbols } from "../../graphics/core-text/symbols";
import { ImageIoSymbols } from "../../graphics/core-graphics/image-io/symbols";
import { TransitionSymbols } from "../uikit/animation/transitions";
import { LayerGravitySymbols } from "../uikit/image/content-gravity";
import { SERVICE_SELF_NAMED } from "../foundation/service-symbols";
import { UIKIT_SELF_NAMED, UIKitSymbols } from "../uikit/exported-symbols";
import { FontSymbols, TextAttributeSymbols, TextNotification } from "../uikit/text/symbols";

/** Exported NSString constants whose value is their own name. */
const SELF_NAMED = [
  "UIApplicationDidFinishLaunchingNotification",
  "UIApplicationWillResignActiveNotification",
  "UIApplicationDidBecomeActiveNotification",
  "UIApplicationDidEnterBackgroundNotification",
  "UIApplicationDidReceiveMemoryWarningNotification",
  "UIApplicationWillEnterForegroundNotification",
  "UIApplicationLaunchOptionsLocalNotificationKey",
  "UIApplicationWillTerminateNotification",
  "UIDeviceOrientationDidChangeNotification",
  "UIKeyboardWillHideNotification",
  "UIKeyboardWillShowNotification",
  "UIKeyboardFrameEndUserInfoKey",
  "UIKeyboardBoundsUserInfoKey",
  "UIImagePickerControllerMediaType",
  "UIImagePickerControllerOriginalImage",
  "UIImagePickerControllerEditedImage",
  "UIImagePickerControllerCropRect",
  "UIImagePickerControllerMediaURL",
  "UIImagePickerControllerReferenceURL",
  "UIScreenDidConnectNotification",
  "UIScreenDidDisconnectNotification",
  "kCGColorSpaceExtendedRange",
  "NSPOSIXErrorDomain",
  "NSStreamDataWrittenToMemoryStreamKey",
  "NSCocoaErrorDomain",
  "NSMachErrorDomain",
  "NSFilePosixPermissions",
  "NSFileSize",
  "NSFileType",
  "NSFileTypeDirectory",
  "NSFileTypeRegular",
  ...Object.values(AuthenticationMethod),
  ProtectionSpaceType.HTTPProxy,
  CLOUD_STORE_CHANGED,
  DEFAULTS_CHANGED,
] as const;
const RENAMED = [
  ["kEAGLColorFormatRGB565", "RGB565"],
  ["kEAGLColorFormatRGBA8", "RGBA8"],
  ["kEAGLDrawablePropertyColorFormat", "EAGLDrawablePropertyColorFormat"],
  ["kEAGLDrawablePropertyRetainedBacking", "EAGLDrawablePropertyRetainedBacking"],
] as const;
const GAME_SERVICES = [
  "GCControllerDidConnectNotification",
  "GCControllerDidDisconnectNotification",
  AUTHENTICATION_CHANGED,
  "GKPlayerDidChangeNotificationName",
  "GKErrorDomain",
] as const;
const FILES_AND_METADATA = [
  "NSFileModificationDate",
  "NSFileCreationDate",
  "NSFileSystemFreeSize",
  "NSFileSystemSize",
  "NSMetadataItemFSContentChangeDateKey",
  "NSMetadataItemFSNameKey",
  "NSMetadataItemURLKey",
  "NSMetadataQueryDidFinishGatheringNotification",
  "NSMetadataQueryDidStartGatheringNotification",
  "NSMetadataQueryDidUpdateNotification",
  "NSMetadataQueryUbiquitousDocumentsScope",
  "NSMetadataUbiquitousItemDownloadingStatusKey",
  "NSMetadataUbiquitousItemHasUnresolvedConflictsKey",
  "NSMetadataUbiquitousItemIsDownloadingKey",
  "NSMetadataUbiquitousItemIsUploadedKey",
  "NSMetadataUbiquitousItemIsUploadingKey",
  "NSMetadataUbiquitousItemPercentDownloadedKey",
  "NSMetadataUbiquitousItemPercentUploadedKey",
  "NSURLIsExcludedFromBackupKey",
  "NSURLIsUbiquitousItemKey",
  "NSURLUbiquitousItemDownloadingStatusCurrent",
  "NSURLUbiquitousItemDownloadingStatusKey",
  "NSURLUbiquitousItemHasUnresolvedConflictsKey",
] as const;
const ATTRIBUTES = [
  ["NSURLProtectionSpaceHTTP", ProtectionSpaceType.HTTP],
  ["NSURLProtectionSpaceHTTPS", ProtectionSpaceType.HTTPS],
  ...Object.entries(CookieProperty).map(([name, value]) => [`NSHTTPCookie${name}`, value] as const),
  ["NSGregorianCalendar", "gregorian"],
] as const;
const symbol = (name: string) => `_${name}`;
/** Exported NSString symbols and the text each one holds, in the order later entries override. */
export function exportedStringNames(): Map<string, string> {
  const names = new Map<string, string>([
    ...Object.entries(FoundationErrorSymbol),
    ["_NSDefaultRunLoopMode", "kCFRunLoopDefaultMode"],
    ["_kCFRunLoopDefaultMode", "kCFRunLoopDefaultMode"],
    ["_NSRunLoopCommonModes", "kCFRunLoopCommonModes"],
    ["_kCFRunLoopCommonModes", "kCFRunLoopCommonModes"],
    ["_NSFilePathErrorKey", "NSFilePath"],
    ["_NSUnderlyingErrorKey", "NSUnderlyingError"],
    ["_NSLocalizedDescriptionKey", "NSLocalizedDescription"],
  ]);
  const add = (entries: Record<string, string>) => {
    for (const [name, value] of Object.entries(entries)) names.set(name, value);
  };
  add(ColorSymbols);
  add(LayerGravitySymbols);
  add(TextAttributeSymbols);
  add(FontSymbols);
  add({ ...AnimationSymbols, ...TransitionSymbols, ...TimingSymbols, ...MusicPlayerSymbols });
  add(CoreAnimationSymbols);
  names.set("_NSXMLParserErrorDomain", XML_ERROR_DOMAIN);
  add({
    ...ExceptionSymbols,
    ...AdSymbols,
    ...ActivitySymbols,
    ...LocationSymbols,
    ...MotionSymbols,
    ...UniformTypeSymbols,
  });
  add({ ...AccountSymbols, ...AddressBookSymbols, ...EventSymbols });
  add({ ...TelephonySymbols, ...SocialSymbols });
  add(SecuritySymbols);
  add(MediaPlayerSymbols);
  add(StoreKitSymbols);
  add(GameKitSymbols);
  for (const [name, value] of Object.entries(ImageIoSymbols)) names.set(symbol(name), value);
  for (const [name, value] of Object.entries(CoreTextSymbols)) names.set(symbol(name), value);
  add(KeyValueSymbols);
  add(AudioSessionSymbols);
  add(AvFoundationSymbols);
  add(CoreVideoSymbols);
  add(CoreMediaSymbols);
  add(TIME_KEYS);
  add(LocaleSymbols);
  add(formatterSymbols());
  add(CFNetworkStrings);
  add(SystemConfigurationStrings);
  for (const value of [...Object.values(LocaleKey), ...PreferencesSymbol])
    names.set(symbol(value), value);
  for (const [name, value] of Object.entries(BundleKey)) names.set(`_kCFBundle${name}Key`, value);
  for (const name of [...SELF_NAMED, ...UIKIT_SELF_NAMED, ...SERVICE_SELF_NAMED])
    names.set(symbol(name), name);
  add(UIKitSymbols);
  for (const [name, value] of RENAMED) names.set(symbol(name), value);
  for (const name of GAME_SERVICES) names.set(symbol(name), name);
  for (const name of [...FILES_AND_METADATA, ...UrlResourceKeys]) names.set(symbol(name), name);
  for (const [name, value] of ATTRIBUTES) names.set(symbol(name), value);
  for (const name of [
    ...Object.values(MovieNotification),
    ...Object.values(MovieUserInfo),
    ...Object.values(TextNotification),
    ...Object.values(TextureLoaderSymbol),
  ])
    names.set(symbol(name), name);
  return names;
}
