const FRAMEWORK = /^\/System\/Library\/Frameworks\/(\w+)\.framework$/u;
/** The frameworks of iOS that this runtime has, in whole or in part. */
const FRAMEWORKS = new Set(
  (
    "Accelerate Accounts AddressBook AddressBookUI AdSupport AssetsLibrary AudioToolbox AudioUnit " +
    "AVFoundation CFNetwork CoreAudio CoreBluetooth CoreFoundation CoreGraphics CoreImage CoreLocation " +
    "CoreMedia CoreMotion CoreTelephony CoreText CoreVideo EventKit EventKitUI ExternalAccessory " +
    "Foundation GameController GameKit GLKit iAd ImageIO MapKit MediaPlayer MessageUI " +
    "MobileCoreServices MultipeerConnectivity OpenAL OpenGLES PassKit QuartzCore QuickLook " +
    "SafariServices Security Social SpriteKit StoreKit SystemConfiguration Twitter UIKit"
  ).split(" "),
);

/** Whether a directory is the bundle of a framework whose code is there, always loaded. */
export function isSystemBundle(path: string): boolean {
  const [, name = ""] = FRAMEWORK.exec(path) ?? [];
  return FRAMEWORKS.has(name);
}
