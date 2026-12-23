import type { LinkedSymbol } from "../../cxx/library/names";
import type { DemandedFramework, FrameworkModule } from "./framework";

const CLASS = "_OBJC_CLASS_$_";
const CLASS_SYMBOL = /^_OBJC_(?:META)?CLASS_\$_/u;

/** `names` matches the plain names of the classes, functions and constants. */
function part(
  name: string,
  names: RegExp,
  load: () => Promise<FrameworkModule>,
): DemandedFramework {
  const wants = (symbol: LinkedSymbol): boolean =>
    names.test(symbol.name.replace(CLASS_SYMBOL, "").replace(/^_/u, ""));
  return { name, wants, load };
}

/** Frameworks and parts of them outside the main bundle; each `framework-*` module is a file. */
export const DEMANDED: readonly DemandedFramework[] = [
  part(
    "AddressBook",
    /^(?:AB|kAB)[A-Z]/u,
    () => import("../services/address-book/framework-address-book"),
  ),
  part("AssetsLibrary", /^AL(?:Asset|Error)/u, () => import("../photos/framework-photos")),
  part(
    "CoreFoundationExtras",
    /^CF(?:(?:MachPort|MessagePort|PlugIn|FileSecurity|URLEnumerator)(?!(?:Instance)?GetTypeID$)|BundleGetPlugIn$|Locale\w+(?:Windows|ScriptManager))/u,
    () => import("../foundation/core-foundation-extras/framework-core-foundation-extras"),
  ),
  part(
    "CFNetworkExtras",
    /^CF(?:FTPCreate|NetDiagnostic|NetworkExecute)/u,
    () => import("../cfnetwork/extras/framework-cfnetwork-extras"),
  ),
  part("CoreBluetooth", /^CB[A-Z]/u, () => import("../bluetooth/framework-bluetooth")),
  part("CoreImage", /^k?CI[A-Z]/u, () => import("../core-image/framework-core-image")),
  part(
    "ExternalAccessory",
    /^EA(?:Accessory|Bluetooth|Session)/u,
    () => import("../accessories/framework-accessories"),
  ),
  part(
    "File versions",
    /^NSFileVersion$/u,
    () => import("../foundation/files/framework-file-versions"),
  ),
  part(
    "Records of motion and movies",
    /^(?:CMMotionActivity|MPMovie(?:Access|Error)Log(?:Event)?|MPTimedMetadata)$/u,
    () => import("../services/records/framework-records"),
  ),
  part(
    "GLKit cube map effects",
    /^GLK(?:ReflectionMap|Skybox)Effect$/u,
    () => import("../glkit/cube-map/framework-cube-map"),
  ),
  part("MapKit", /^MK[A-Z]/u, () => import("../mapkit/framework-mapkit")),
  part("MultipeerConnectivity", /^k?MC[A-Z]/u, () => import("../multipeer/framework-multipeer")),
  part(
    "PDF",
    /^k?CGPDF|^CGContext(?:DrawPDFPage|BeginPage|EndPage)$|^UIGraphics\w*PDF/u,
    () => import("../pdf/framework-pdf"),
  ),
  part(
    "CoreGraphics extras",
    /^kCGFontVariationAxis|^CGFont(?:CopyTableTags|CopyVariation|CreateCopyWith|CopyGlyphName|GetGlyphWithGlyphName|GetStemV)|^CGColorSpace(?:CreateLab|CreateIndexed|GetColorTable|CreateWithICCProfile|CopyICCProfile)$/u,
    () => import("../quartz-extras/framework-quartz-extras"),
  ),
  part("SpriteKit video", /^SKVideoNode$/u, () => import("../spritekit/video/framework-video")),
  part(
    "TextKit",
    /^NS(?:LayoutManager|TextStorage|TextContainer|TextAttachment|TextTab|TabColumnTerminators)/u,
    () => import("../text-kit/framework-text-kit"),
  ),
  part(
    "CoreTextExtras",
    /^CT(?:RunDelegate|TextTab|GlyphInfo|Font(?:Descriptor|Collection)|GetCoreTextVersion|FrameGet(?:Path|FrameAttributes)$|LineGetBoundsWithOptions|TypesetterCreateWithAttributedStringAndOptions|Typesetter.+WithOffset|FontManager(?:Create|\w+URLs)|FontCopy(?:Attribute|AvailableTables|CharacterSet|Feature|FontDescriptor|LocalizedName|Name|Table|Traits|Variation)|FontCreate(?:For|Path|UI|WithFont|WithNameAnd)|FontGet(?:GlyphCount|GlyphWithName|Lig|Slant|String|Underline|Vertical))/u,
    () => import("../core-text/framework-core-text-extras"),
  ),
  part(
    "TextDocuments",
    /^(?:RetroveTextDocuments|NS\w+Document(?:Type|Attribute|Option))$/u,
    () => import("../text-documents/framework-text-documents"),
  ),
  part("PassKit", /^PK(?:Pass|Object|AddPasses)/u, () => import("../passkit/framework-passkit")),
  part(
    "Calendar and preview screens",
    /^(?:EK(?:Alarm|CalendarChooser|Event(?:Edit)?ViewController|EventStoreChangedNotification|Participant|Recurrence\w+|Source|StructuredLocation)|EventKitUIBundle|QLPreviewController|SSReadingList)$/u,
    () => import("../system-screens/framework-system-screens"),
  ),
  part(
    "UIKit's less used classes",
    /^UI(?:ActivityItemProvider|DictationPhrase|Document(?:StateChanged.*)?|PopoverBackgroundView|SearchDisplayController|SplitViewController|Text(?:Checker|InputMode|SelectionRect)|VideoEditorController)$/u,
    () => import("../uikit/parts/framework-parts"),
  ),
  part(
    "View controller transitions",
    /^UI(?:PercentDrivenInteractiveTransition|ModalTransitionContext|TransitionContext(?:From|To)ViewControllerKey)$/u,
    () => import("../uikit/transitions/framework-transitions"),
  ),
  part(
    "UIKit Dynamics",
    /^UI(?:Dynamic(?:Animator(?:Target)?|Behavior|ItemBehavior)|(?:Attachment|Collision|Gravity|Push|Snap)Behavior)$/u,
    () => import("../uikit/dynamics/framework-dynamics"),
  ),
];

/** The frameworks an image needs beyond the ones that are always there. */
export function demandedFrameworks(imports: readonly LinkedSymbol[]): readonly DemandedFramework[] {
  return DEMANDED.filter(({ wants }) => imports.some(wants));
}
/** The frameworks that have a class an app looks up by name. */
export function frameworksWithClass(name: string): readonly DemandedFramework[] {
  return demandedFrameworks([{ name: `${CLASS}${name}`, library: null }]);
}
