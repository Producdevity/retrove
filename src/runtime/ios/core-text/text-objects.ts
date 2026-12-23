import { QuartzTable } from "../../graphics/core-graphics/quartz-table";
import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../abi/scalars";
import { quartzTypeId } from "../abi/type-ids";
import type { GuestArguments } from "../objc/host";
import { CORE_TEXT_ALIGNMENTS } from "../objc/core-text-paragraph";
import type { GuestFunctions } from "../objc/runtime-functions";
import { wordsAt, type CoreTextExtras } from "./context";
import { glyphName, namedGlyph } from "./font-names";

const Create = { Callbacks: 0, Context: 1 } as const;
/** The words of CTRunDelegateCallbacks. */
const Callback = { Version: 0, Dealloc: 1, Ascent: 2, Descent: 3, Width: 4, Count: 5 } as const;
const Tab = { Alignment: 0, Location: 1, Options: 3 } as const;
const Info = { Glyph: 0, Font: 1, Base: 2, Collection: 1 } as const;
const BYTE = 0xff;
const WORD = 0xffff;

/** CTRunDelegate: callbacks that size characters the app draws itself. */
export function delegateFunctions({ access, read, call }: CoreTextExtras): GuestFunctions {
  const { delegates } = access().tables;
  return {
    _CTRunDelegateGetTypeID: () => quartzTypeId("CTRunDelegate"),
    _CTRunDelegateCreate: (a: GuestArguments) => {
      if (!a(Create.Callbacks)) return 0;
      const refCon = a(Create.Context),
        callbacks = wordsAt({ read }, a(Create.Callbacks), Callback.Count);
      const ask = async (index: number) => {
        const code = callbacks[index];
        return code ? floatFromBits(Number(await call(code, [refCon]))) : 0;
      };
      return delegates.add({
        refCon,
        metrics: async () => ({
          ascent: await ask(Callback.Ascent),
          descent: await ask(Callback.Descent),
          width: await ask(Callback.Width),
        }),
        dispose: async () => {
          const dealloc = callbacks[Callback.Dealloc];
          if (dealloc) await call(dealloc, [refCon]);
        },
      });
    },
    _CTRunDelegateGetRefCon: (a: GuestArguments) => delegates.get(a(0))?.refCon ?? 0,
  };
}

/** CTTextTab, whose objects are NSTextTabs. */
export function tabFunctions({ send, loadClass }: CoreTextExtras): GuestFunctions {
  // The two alignments that differ trade places, so the same map leads back.
  const swapped = (alignment: number) => CORE_TEXT_ALIGNMENTS.get(alignment) ?? alignment;
  return {
    _CTTextTabGetTypeID: () => quartzTypeId("CTTextTab"),
    _CTTextTabCreate: async (a: GuestArguments) => {
      const tab = await send(await loadClass("NSTextTab"), "alloc"),
        location = doubleFromBits(a(Tab.Location), a(Tab.Location + 1));
      return send(
        tab,
        "initWithTextAlignment:location:options:",
        ...[swapped(a(Tab.Alignment) & BYTE), floatBits(location), a(Tab.Options)],
      );
    },
    _CTTextTabGetAlignment: async (a: GuestArguments) =>
      a(0) ? swapped(await send(a(0), "alignment")) : 0,
    _CTTextTabGetLocation: async (a: GuestArguments) =>
      doubleBits(a(0) ? floatFromBits(await send(a(0), "location")) : 0),
    _CTTextTabGetOptions: (a: GuestArguments) => (a(0) ? send(a(0), "options") : 0),
  };
}

interface GlyphInfo {
  /** Owned by the object; 0 when it was made from an identifier. */
  readonly name: number;
  readonly identifier: number;
  readonly collection: number;
}
/** CTGlyphInfo: which glyph stands for some text. */
export function glyphInfoFunctions(extras: CoreTextExtras): GuestFunctions {
  const { access, graphics, service, font } = extras;
  const infos = new QuartzTable<GlyphInfo>(access().platform.memory, async ({ name }) => {
    if (name) await service.release(name);
  });
  graphics().parts.addTable(infos, "CTGlyphInfo");
  return {
    _CTGlyphInfoGetTypeID: () => quartzTypeId("CTGlyphInfo"),
    _CTGlyphInfoCreateWithGlyphName: (a: GuestArguments) => {
      const found = font(a(Info.Font));
      if (!a(Info.Glyph) || !found) return 0;
      const name = service.retain(service.string(service.text(a(Info.Glyph))));
      const identifier = namedGlyph(found.face, service.text(name));
      return infos.add({ name, identifier, collection: 0 });
    },
    _CTGlyphInfoCreateWithGlyph: (a: GuestArguments) => {
      const found = font(a(Info.Font)),
        glyph = a(Info.Glyph) & WORD;
      if (!found) return 0;
      const text = glyphName(found.face, glyph);
      const name = text === undefined ? 0 : service.retain(service.string(text));
      return infos.add({ name, identifier: glyph, collection: 0 });
    },
    _CTGlyphInfoCreateWithCharacterIdentifier: (a: GuestArguments) =>
      infos.add({
        name: 0,
        identifier: a(Info.Glyph) & WORD,
        collection: a(Info.Collection) & WORD,
      }),
    _CTGlyphInfoGetGlyphName: (a: GuestArguments) => infos.get(a(0))?.name ?? 0,
    _CTGlyphInfoGetCharacterIdentifier: (a: GuestArguments) => infos.get(a(0))?.identifier ?? 0,
    _CTGlyphInfoGetCharacterCollection: (a: GuestArguments) => infos.get(a(0))?.collection ?? 0,
  };
}
