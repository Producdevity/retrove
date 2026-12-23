import type { LinkedSymbol } from "../../cxx/library/names";
import type { DemandedFramework, FrameworkModule } from "./framework";

const CLASS = "_OBJC_CLASS_$_";
const CLASS_SYMBOL = /^_OBJC_(?:META)?CLASS_\$_/u;

interface Part {
  /** The classes of iOS 7.1 it has. */
  readonly classes?: string;
  /** Matches its functions and constants, without their underscore. */
  readonly symbols?: RegExp;
  readonly load: () => Promise<FrameworkModule>;
}
function part(name: string, { classes = "", symbols, load }: Part): DemandedFramework {
  const known = new Set(classes.split(" "));
  const wants = ({ name: symbol }: LinkedSymbol): boolean =>
    CLASS_SYMBOL.test(symbol)
      ? known.has(symbol.replace(CLASS_SYMBOL, ""))
      : (symbols?.test(symbol.replace(/^_/u, "")) ?? false);
  return { name, wants, load };
}

/** Frameworks and parts of them outside the main bundle; each `framework-*` module is a file. */
export const DEMANDED: readonly DemandedFramework[] = [
  part("AddressBook", {
    classes:
      "ABPeoplePickerNavigationController ABNewPersonViewController ABPersonViewController ABUnknownPersonViewController",
    symbols: /^k?AB[A-Z]/u,
    load: () => import("../services/address-book/framework-address-book"),
  }),
  part("AssetsLibrary", {
    classes: "ALAsset ALAssetRepresentation ALAssetsFilter ALAssetsGroup ALAssetsLibrary",
    symbols: /^AL(?:Asset|Error)/u,
    load: () => import("../photos/framework-photos"),
  }),
  part("CoreFoundationExtras", {
    symbols:
      /^CF(?:(?:MachPort|MessagePort|PlugIn|FileSecurity|URLEnumerator)(?!(?:Instance)?GetTypeID$)|BundleGetPlugIn$|Locale\w+(?:Windows|ScriptManager))/u,
    load: () => import("../foundation/core-foundation-extras/framework-core-foundation-extras"),
  }),
  part("CFNetworkExtras", {
    symbols: /^CF(?:FTPCreate|NetDiagnostic|NetworkExecute)/u,
    load: () => import("../cfnetwork/extras/framework-cfnetwork-extras"),
  }),
  part("CoreBluetooth", {
    classes:
      "CBUUID CBService CBCharacteristic CBDescriptor CBMutableService CBMutableCharacteristic CBMutableDescriptor CBCentralManager CBPeripheral CBPeripheralManager CBCentral CBATTRequest",
    symbols: /^CB[A-Z]/u,
    load: () => import("../bluetooth/framework-bluetooth"),
  }),
  part("CoreImage", {
    classes: "CIVector CIColor CIImage CIFilter CIContext CIDetector CIFeature CIFaceFeature",
    symbols: /^k?CI[A-Z]/u,
    load: () => import("../core-image/framework-core-image"),
  }),
  part("ExternalAccessory", {
    classes: "EAAccessory EAAccessoryManager EASession",
    symbols: /^EA(?:Accessory|Bluetooth)/u,
    load: () => import("../accessories/framework-accessories"),
  }),
  part("CoreData", {
    classes:
      "NSManagedObjectModel NSEntityDescription NSPropertyDescription NSAttributeDescription NSRelationshipDescription NSFetchedPropertyDescription NSExpressionDescription NSPersistentStoreRequest NSFetchRequest NSSaveChangesRequest NSFetchRequestExpression NSPersistentStoreCoordinator NSPersistentStore NSManagedObject NSManagedObjectID NSManagedObjectContext NSMergePolicy NSMergeConflict NSFetchedResultsController NSMappingModel NSEntityMapping NSPropertyMapping NSMigrationManager NSEntityMigrationPolicy",
    symbols:
      /^NS(?:CoreDataVersionNumber$|SQLite|Persistent|Migrat|ManagedObjectContext|Store(?:Type|UUID|ModelVersion)|(?:Added|Removed|UUIDChanged)PersistentStores|(?:Inserted|Updated|Deleted|Refreshed|Invalidated|InvalidatedAll)ObjectsKey$|DetailedErrorsKey$|Validation\w+ErrorKey$|Affected(?:Stores|Objects)ErrorKey$|(?:Binary|InMemory)StoreType$|ReadOnlyPersistentStore|IgnorePersistentStore|InferMappingModel|\w*MergePolicy$)/u,
    load: () => import("../coredata/framework-coredata"),
  }),
  part("File versions", {
    classes: "NSFileVersion",
    load: () => import("../foundation/files/framework-file-versions"),
  }),
  part("Motion activity", {
    classes: "CMMotionActivity",
    load: () => import("../services/motion-activity/framework-motion-activity"),
  }),
  part("GLKit cube map effects", {
    classes: "GLKReflectionMapEffect GLKSkyboxEffect",
    load: () => import("../glkit/cube-map/framework-cube-map"),
  }),
  part("MapKit", {
    classes:
      "MKShape MKPointAnnotation MKMultiPoint MKPolyline MKGeodesicPolyline MKPolygon MKCircle MKMapCamera MKMapView MKAnnotationView MKPinAnnotationView MKOverlayRenderer MKOverlayView MKUserLocation MKOverlayPathRenderer MKOverlayPathView MKCircleRenderer MKCircleView MKPolygonRenderer MKPolygonView MKPolylineRenderer MKPolylineView MKTileOverlay MKTileOverlayRenderer MKPlacemark MKMapItem MKDirectionsRequest MKDirections MKDirectionsResponse MKETAResponse MKRoute MKRouteStep MKLocalSearchRequest MKLocalSearch MKLocalSearchResponse MKMapSnapshotOptions MKMapSnapshot MKMapSnapshotter MKReverseGeocoder MKDistanceFormatter MKUserTrackingBarButtonItem",
    symbols: /^MK[A-Z]/u,
    load: () => import("../mapkit/framework-mapkit"),
  }),
  part("MultipeerConnectivity", {
    classes:
      "MCPeerID MCSession MCNearbyServiceAdvertiser MCNearbyServiceBrowser MCAdvertiserAssistant MCBrowserViewController",
    symbols: /^k?MC[A-Z]/u,
    load: () => import("../multipeer/framework-multipeer"),
  }),
  part("PDF", {
    symbols: /^k?CGPDF|^CGContext(?:DrawPDFPage|BeginPage|EndPage)$|^UIGraphics\w*PDF/u,
    load: () => import("../pdf/framework-pdf"),
  }),
  part("CoreGraphics extras", {
    symbols:
      /^kCGFontVariationAxis|^CGFont(?:CopyTableTags|CopyVariation|CreateCopyWith|CopyGlyphName|GetGlyphWithGlyphName|GetStemV)|^CGColorSpace(?:CreateLab|CreateIndexed|GetColorTable|CreateWithICCProfile|CopyICCProfile)$/u,
    load: () => import("../quartz-extras/framework-quartz-extras"),
  }),
  part("SpriteKit", {
    classes:
      "SKAction SKCropNode SKEffectNode SKEmitterNode SKKeyframeSequence SKLabelNode SKNode SKPhysicsBody SKPhysicsContact SKPhysicsJoint SKPhysicsJointFixed SKPhysicsJointLimit SKPhysicsJointPin SKPhysicsJointSliding SKPhysicsJointSpring SKPhysicsWorld SKScene SKShapeNode SKSpriteNode SKTexture SKTextureAtlas SKTransition SKVideoNode SKView",
    load: () => import("../spritekit/framework-spritekit"),
  }),
  part("TextKit", {
    classes: "NSTextTab NSTextAttachment NSTextContainer NSLayoutManager NSTextStorage",
    symbols: /^NS(?:TabColumnTerminators|TextStorage)/u,
    load: () => import("../text-kit/framework-text-kit"),
  }),
  part("CoreTextExtras", {
    symbols:
      /^CT(?:RunDelegate|TextTab|GlyphInfo|Font(?:Descriptor|Collection)|GetCoreTextVersion|FrameGet(?:Path|FrameAttributes)$|LineGetBoundsWithOptions|TypesetterCreateWithAttributedStringAndOptions|Typesetter.+WithOffset|FontManager(?:Create|\w+URLs)|FontCopy(?:Attribute|AvailableTables|CharacterSet|Feature|FontDescriptor|LocalizedName|Name|Table|Traits|Variation)|FontCreate(?:For|Path|UI|WithFont|WithNameAnd)|FontGet(?:GlyphCount|GlyphWithName|Lig|Slant|String|Underline|Vertical))/u,
    load: () => import("../core-text/framework-core-text-extras"),
  }),
  part("TextDocuments", {
    classes: "RetroveTextDocuments",
    symbols: /^NS\w+Document(?:Type|Attribute|Option)$/u,
    load: () => import("../text-documents/framework-text-documents"),
  }),
  part("PassKit", {
    classes: "PKObject PKPass PKPassLibrary PKAddPassesViewController",
    symbols: /^PK(?:Pass|Object|AddPasses)/u,
    load: () => import("../passkit/framework-passkit"),
  }),
  part("Calendar and preview screens", {
    classes:
      "EKAlarm EKStructuredLocation EKSource EKParticipant EKRecurrenceDayOfWeek EKRecurrenceEnd EKRecurrenceRule EKCalendarChooser EKEventEditViewController EKEventViewController QLPreviewController SSReadingList",
    symbols: /^(?:EKEventStoreChangedNotification|EventKitUIBundle)$/u,
    load: () => import("../system-screens/framework-system-screens"),
  }),
  part("UIKit's less used classes", {
    classes:
      "UIActivityItemProvider UITextChecker UITextInputMode UITextSelectionRect UIDictationPhrase UIPopoverBackgroundView UIVideoEditorController UISplitViewController UISearchDisplayController UIDocument",
    symbols: /^UIDocumentStateChanged/u,
    load: () => import("../uikit/parts/framework-parts"),
  }),
  part("View controller transitions", {
    classes: "UIPercentDrivenInteractiveTransition",
    symbols: /^UITransitionContext(?:From|To)ViewControllerKey$/u,
    load: () => import("../uikit/transitions/framework-transitions"),
  }),
  part("UIKit Dynamics", {
    classes:
      "UIDynamicBehavior UIGravityBehavior UIPushBehavior UISnapBehavior UIDynamicItemBehavior UICollisionBehavior UIAttachmentBehavior UIDynamicAnimator",
    load: () => import("../uikit/dynamics/framework-dynamics"),
  }),
];

/** The frameworks that have any of the symbols and are not always there. */
export function demandedFrameworks(imports: readonly LinkedSymbol[]): readonly DemandedFramework[] {
  return DEMANDED.filter(({ wants }) => imports.some(wants));
}
/** The frameworks that have a class an app looks up by name. */
export function frameworksWithClass(name: string): readonly DemandedFramework[] {
  return demandedFrameworks([{ name: `${CLASS}${name}`, library: null }]);
}
