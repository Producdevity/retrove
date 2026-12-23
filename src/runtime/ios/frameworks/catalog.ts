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
  part("AssetsLibrary", /^AL(?:Asset|Error)/u, () => import("../photos/framework-photos")),
  part("CoreBluetooth", /^CB[A-Z]/u, () => import("../bluetooth/framework-bluetooth")),
  part(
    "ExternalAccessory",
    /^EA(?:Accessory|Bluetooth|Session)/u,
    () => import("../accessories/framework-accessories"),
  ),
  part("MultipeerConnectivity", /^k?MC[A-Z]/u, () => import("../multipeer/framework-multipeer")),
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
];

/** The frameworks an image needs beyond the ones that are always there. */
export function demandedFrameworks(imports: readonly LinkedSymbol[]): readonly DemandedFramework[] {
  return DEMANDED.filter(({ wants }) => imports.some(wants));
}
/** The frameworks that have a class an app looks up by name. */
export function frameworksWithClass(name: string): readonly DemandedFramework[] {
  return demandedFrameworks([{ name: `${CLASS}${name}`, library: null }]);
}
