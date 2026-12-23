import type { QuartzType } from "../../ios/abi/type-ids";
import { quartzTypeId } from "../../ios/abi/type-ids";
import type { Imports } from "../core-graphics/context-calls";
import type { HandleTable } from "../core-graphics/quartz-types";
import { fontGlyphImports } from "./font-glyph-imports";
import { fontImports } from "./font-imports";
import { fontManagerImports } from "./font-manager-imports";
import { frameImports, setterImports } from "./frame-imports";
import type { CoreTextPlatform } from "./host";
import { lineImports } from "./line-imports";
import { paragraphImports } from "./paragraph-imports";
import { runImports } from "./run-imports";
import { coreTextTables, type CoreTextTables } from "./tables";
import { typesetterImports } from "./typesetter-imports";

export interface CoreText {
  readonly imports: Imports;
  readonly tables: readonly HandleTable[];
  readonly types: ReadonlyArray<readonly [HandleTable, QuartzType]>;
  readonly access: CoreTextAccess;
}
/** What the rarely used CoreText functions are built on. */
export interface CoreTextAccess {
  readonly platform: CoreTextPlatform;
  readonly tables: CoreTextTables;
}

/** The CoreText subset apps use for measuring and drawing styled text. */
export function coreText(platform: CoreTextPlatform): CoreText {
  const tables = coreTextTables(platform);
  const imports: Imports = {
    ...fontImports(platform, tables.fonts),
    ...fontGlyphImports(platform, tables.fonts),
    ...fontManagerImports(platform),
    ...paragraphImports(platform, tables.styles),
    ...lineImports(platform, tables),
    ...runImports(platform, tables),
    ...typesetterImports(platform, tables),
    ...setterImports(platform, tables),
    ...frameImports(platform, tables),
    _CTFontGetTypeID: () => quartzTypeId("CTFont"),
    _CTLineGetTypeID: () => quartzTypeId("CTLine"),
    _CTRunGetTypeID: () => quartzTypeId("CTRun"),
    _CTFramesetterGetTypeID: () => quartzTypeId("CTFramesetter"),
    _CTTypesetterGetTypeID: () => quartzTypeId("CTTypesetter"),
    _CTFrameGetTypeID: () => quartzTypeId("CTFrame"),
    _CTParagraphStyleGetTypeID: () => quartzTypeId("CTParagraphStyle"),
  };
  const types: ReadonlyArray<readonly [HandleTable, QuartzType]> = [
    [tables.fonts, "CTFont"],
    [tables.lines, "CTLine"],
    [tables.runs, "CTRun"],
    [tables.setters, "CTFramesetter"],
    [tables.typesetters, "CTTypesetter"],
    [tables.frames, "CTFrame"],
    [tables.styles, "CTParagraphStyle"],
    [tables.delegates, "CTRunDelegate"],
  ];
  return { imports, tables: types.map(([table]) => table), types, access: { platform, tables } };
}
