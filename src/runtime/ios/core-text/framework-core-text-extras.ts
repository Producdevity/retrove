import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import type { GuestFunctions } from "../objc/runtime-functions";
import { collectionFunctions } from "./collections";
import { coreTextExtras, type CoreTextExtras } from "./context";
import { fontCreation } from "./font-creation";
import { fontDescriptorFunctions, OpenedFonts } from "./font-descriptors";
import { managerFunctions } from "./font-manager";
import { fontQueries } from "./font-queries";
import { delegateFunctions, glyphInfoFunctions, tabFunctions } from "./text-objects";
import { typesettingFunctions } from "./typesetting";

/** kCTVersionNumber10_9, which iOS 7 shares. */
const CORE_TEXT_VERSION = 0x0006_0000;
const NAMES = `
CTFontCopyFeatures CTFontCopyFeatureSettings CTFontCopyAttribute CTFontCopyAvailableTables CTFontCopyCharacterSet CTFontCopyFontDescriptor
CTFontCopyLocalizedName CTFontCopyName CTFontCopyNameForGlyph CTFontCopyTable CTFontCopyTraits
CTFontCopyVariation CTFontCopyVariationAxes CTFontCreateForString CTFontCreateForStringWithLanguage
CTFontCreatePathForGlyph CTFontCreateUIFontForLanguage CTFontCreateWithFontDescriptor
CTFontCreateWithFontDescriptorAndOptions CTFontCreateWithNameAndOptions CTFontGetGlyphCount
CTFontGetGlyphWithName CTFontGetLigatureCaretPositions CTFontGetSlantAngle CTFontGetStringEncoding
CTFontGetUnderlinePosition CTFontGetUnderlineThickness CTFontGetVerticalTranslationsForGlyphs
CTFontCollectionCreateCopyWithFontDescriptors CTFontCollectionCreateFromAvailableFonts
CTFontCollectionCreateMatchingFontDescriptors CTFontCollectionGetTypeID
CTFontCollectionCreateMatchingFontDescriptorsSortedWithCallback
CTFontCollectionCreateWithFontDescriptors CTFontDescriptorCopyAttribute
CTFontDescriptorCopyAttributes CTFontDescriptorCopyLocalizedAttribute
CTFontDescriptorCreateCopyWithAttributes CTFontDescriptorCreateCopyWithFamily
CTFontDescriptorCreateCopyWithFeature CTFontDescriptorCreateCopyWithSymbolicTraits
CTFontDescriptorCreateCopyWithVariation CTFontDescriptorCreateMatchingFontDescriptor
CTFontDescriptorCreateMatchingFontDescriptors CTFontDescriptorCreateWithAttributes
CTFontDescriptorCreateWithNameAndSize CTFontDescriptorGetTypeID
CTFontDescriptorMatchFontDescriptorsWithProgressHandler CTFontManagerCreateFontDescriptorFromData
CTFontManagerCreateFontDescriptorsFromURL CTFontManagerRegisterFontsForURLs
CTFontManagerUnregisterFontsForURLs CTFrameGetFrameAttributes CTFrameGetPath CTGetCoreTextVersion
CTGlyphInfoCreateWithCharacterIdentifier CTGlyphInfoCreateWithGlyph CTGlyphInfoCreateWithGlyphName
CTGlyphInfoGetCharacterCollection CTGlyphInfoGetCharacterIdentifier CTGlyphInfoGetGlyphName
CTGlyphInfoGetTypeID CTLineGetBoundsWithOptions CTRunDelegateCreate CTRunDelegateGetRefCon
CTRunDelegateGetTypeID CTTextTabCreate CTTextTabGetAlignment CTTextTabGetLocation
CTTextTabGetOptions CTTextTabGetTypeID CTTypesetterCreateLineWithOffset
CTTypesetterCreateWithAttributedStringAndOptions CTTypesetterSuggestClusterBreakWithOffset
CTTypesetterSuggestLineBreakWithOffset
`;

function functions(extras: CoreTextExtras): GuestFunctions {
  const opened = new OpenedFonts(extras);
  return {
    ...{ ...fontQueries(extras), ...fontCreation(extras) },
    ...fontDescriptorFunctions(extras, opened),
    ...managerFunctions(extras, opened),
    ...collectionFunctions(extras),
    ...{ ...delegateFunctions(extras), ...tabFunctions(extras), ...glyphInfoFunctions(extras) },
    ...typesettingFunctions(extras),
    _CTGetCoreTextVersion: () => CORE_TEXT_VERSION,
  };
}

/** The CoreText functions few apps use. CoreText itself starts later, so they are made on first use. */
export function install(framework: FrameworkHost): FrameworkExports {
  let made: GuestFunctions | undefined;
  const find = () => (made ??= functions(coreTextExtras(framework)));
  return {
    functions: Object.fromEntries(
      NAMES.trim()
        .split(/\s+/u)
        .map((name) => [`_${name}`, (args) => find()[`_${name}`]?.(args)]),
    ),
  };
}
