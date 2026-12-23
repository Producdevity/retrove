import type { Face } from "../../graphics/core-text/faces";
import type { InstalledFont } from "../../graphics/fonts/installed";
import { quartzTypeId } from "../abi/type-ids";
import { floatFromBits } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import { replyLater } from "../services/host";
import { DescriptorKey } from "../uikit/font-attributes";
import type { FontAttributes } from "../uikit/font-descriptors";
import type { CoreTextExtras } from "./context";
import { fontAttribute } from "./font-queries";
import { describedFont } from "../../graphics/core-text/font-imports";

const Arg = { Descriptor: 0, Key: 1, Language: 2, Mandatory: 1 } as const;
const Feature = { Type: 1, Selector: 2 } as const;
const Variation = { Axis: 1, Value: 2 } as const;
const Traits = { Value: 1, Mask: 2 } as const;
const Progress = { Descriptors: 0, Mandatory: 1, Block: 2 } as const;
/** CTFontDescriptorMatchingState. */
const Matching = { DidBegin: 0, DidFinish: 1, DidMatch: 7, DidFail: 8 } as const;
const URL_ATTRIBUTE = "NSCTFontFileURLAttribute";
const FEATURES = "NSCTFontFeatureSettingsAttribute";
const VARIATION = "NSCTFontVariationAttribute";

/** Reads what decides a match out of a CFSet of attribute names. */
export async function mandatoryKeys(
  { service }: CoreTextExtras,
  set: number,
): Promise<ReadonlySet<string>> {
  const keys = new Set<string>();
  for (const key of Object.values(DescriptorKey))
    if (set && (await service.send(set, "containsObject:", [service.string(key)]))) keys.add(key);
  return keys;
}
/** Descriptors of files that are opened without registering their fonts. */
export class OpenedFonts {
  readonly #paths = new Map<string, string>();
  constructor(private readonly extras: CoreTextExtras) {}
  /** The attributes that name a font of the app, wherever it goes. */
  attributes(font: InstalledFont): FontAttributes {
    const { service, descriptors } = this.extras,
      key = `${descriptors.opened.size}`;
    descriptors.opened.set(key, font.face);
    return new Map([
      [DescriptorKey.Name, service.string(font.face.postScript)],
      [DescriptorKey.Family, service.string(font.face.family)],
      [DescriptorKey.Opened, service.string(key)],
    ]);
  }
  async atUrl(url: number): Promise<FontAttributes | undefined> {
    const { platform } = this.extras.access(),
      { service } = this.extras,
      path = await platform.urlPath(url);
    if (path === null) return undefined;
    const known = this.#paths.get(path);
    if (known !== undefined) {
      const face = this.extras.descriptors.opened.get(known);
      if (face)
        return new Map([
          [DescriptorKey.Name, service.string(face.postScript)],
          [DescriptorKey.Family, service.string(face.family)],
          [DescriptorKey.Opened, service.string(known)],
          [URL_ATTRIBUTE, url],
        ]);
    }
    const bytes = await platform.readFile(path),
      font = bytes && (await platform.installed.open({ bytes, path }));
    if (!font) return undefined;
    this.#paths.set(path, `${this.extras.descriptors.opened.size}`);
    return new Map([...this.attributes(font), [URL_ATTRIBUTE, url]]);
  }
}

/** CTFontDescriptor, whose objects are UIFontDescriptors. */
export function fontDescriptorFunctions(
  extras: CoreTextExtras,
  opened: OpenedFonts,
): GuestFunctions {
  const { service, descriptors, access } = extras;
  const owned = async (pointer: number | Promise<number>) => service.retain(await pointer);
  const read = async (dictionary: number): Promise<FontAttributes> => {
    const values = await descriptors.fromDictionary(dictionary),
      url = values.get(URL_ATTRIBUTE),
      file = url ? await opened.atUrl(url) : undefined;
    return new Map([...values, ...(file ?? [])]);
  };
  const attribute = async (self: number, key: string): Promise<number> => {
    if (!descriptors.has(self)) return 0;
    const own = descriptors.get(self).values.get(key);
    if (own) return service.retain(own);
    if (key === DescriptorKey.Size) return 0;
    const font = (await descriptors.matches(self, new Set())).length
      ? describedFont(access().platform, self, 0)
      : undefined;
    return font ? fontAttribute(extras, font, key) : 0;
  };
  return {
    _CTFontDescriptorGetTypeID: () => quartzTypeId("CTFontDescriptor"),
    _CTFontDescriptorCreateWithNameAndSize: async (a: GuestArguments) => {
      const size = floatFromBits(a(1)),
        name = a(Arg.Descriptor);
      return owned(
        descriptors.make(
          new Map([
            ...(name ? ([[DescriptorKey.Name, name]] as const) : []),
            ...(size ? ([[DescriptorKey.Size, await descriptors.size(size)]] as const) : []),
          ]),
        ),
      );
    },
    _CTFontDescriptorCreateWithAttributes: async (a: GuestArguments) =>
      owned(descriptors.make(await read(a(0)))),
    _CTFontDescriptorCopyAttributes: async (a: GuestArguments) => {
      if (!descriptors.has(a(Arg.Descriptor))) return 0;
      const values = new Map(descriptors.get(a(Arg.Descriptor)).values);
      values.delete(DescriptorKey.Opened);
      return owned(descriptors.dictionary(values));
    },
    _CTFontDescriptorCopyAttribute: (a: GuestArguments) =>
      a(Arg.Key) ? attribute(a(Arg.Descriptor), service.text(a(Arg.Key))) : 0,
    _CTFontDescriptorCopyLocalizedAttribute: async (a: GuestArguments) => {
      const value = a(Arg.Key) ? await attribute(a(Arg.Descriptor), service.text(a(Arg.Key))) : 0;
      if (a(Arg.Language))
        extras.write(a(Arg.Language), value ? service.retain(service.string("en")) : 0);
      return value;
    },
    ...descriptorCopies(extras, read),
    ...descriptorMatching(extras),
  };
}

function descriptorCopies(
  extras: CoreTextExtras,
  read: (dictionary: number) => Promise<FontAttributes>,
): GuestFunctions {
  const { service, descriptors, send, loadClass } = extras;
  const copy =
    (change: (self: number, a: GuestArguments) => Promise<number>) => async (a: GuestArguments) =>
      descriptors.has(a(Arg.Descriptor)) ? service.retain(await change(a(Arg.Descriptor), a)) : 0;
  const with_ = (self: number, values: FontAttributes) => descriptors.derived(self, [], values);
  return {
    _CTFontDescriptorCreateCopyWithAttributes: copy(async (self, a) =>
      with_(self, await read(a(1))),
    ),
    _CTFontDescriptorCreateCopyWithFamily: copy(async (self, a) => {
      const made = await send(self, "fontDescriptorWithFamily:", a(1));
      const found = await descriptors.matches(made, new Set([DescriptorKey.Family]));
      return found.length ? made : 0;
    }),
    _CTFontDescriptorCreateCopyWithSymbolicTraits: copy(async (self, a) => {
      const traits = await send(self, "symbolicTraits"),
        wanted = (traits & ~a(Traits.Mask)) | (a(Traits.Value) & a(Traits.Mask));
      const made = await send(self, "fontDescriptorWithSymbolicTraits:", wanted);
      const [face] = await descriptors.matches(made, new Set([DescriptorKey.Traits]));
      // No descriptor when the family has no such face.
      if (!face || (face.traits & a(Traits.Mask)) !== (wanted & a(Traits.Mask))) return 0;
      return descriptors.derived(
        made,
        [DescriptorKey.Traits],
        new Map([[DescriptorKey.Name, service.string(face.postScript)]]),
      );
    }),
    _CTFontDescriptorCreateCopyWithFeature: copy(async (self, a) => {
      const setting = await descriptors.dictionary(
        new Map([
          ["CTFeatureTypeIdentifier", a(Feature.Type)],
          ["CTFeatureSelectorIdentifier", a(Feature.Selector)],
        ]),
      );
      const before = descriptors.get(self).values.get(FEATURES);
      const list = before
        ? await send(before, "arrayByAddingObject:", setting)
        : service.array([setting]);
      return with_(self, new Map([[FEATURES, list]]));
    }),
    _CTFontDescriptorCreateCopyWithVariation: copy(async (self, a) => {
      const before = descriptors.get(self).values.get(VARIATION);
      const values = await send(await loadClass("NSMutableDictionary"), "dictionary");
      if (before) await service.send(values, "addEntriesFromDictionary:", [before]);
      const value = await descriptors.size(floatFromBits(a(Variation.Value)));
      await service.send(values, "setObject:forKey:", [value, a(Variation.Axis)]);
      return with_(self, new Map([[VARIATION, values]]));
    }),
  };
}

function descriptorMatching(extras: CoreTextExtras): GuestFunctions {
  const { service, descriptors, items } = extras;
  const matches = async (a: GuestArguments): Promise<readonly Face[]> =>
    descriptors.has(a(Arg.Descriptor))
      ? descriptors.matches(a(Arg.Descriptor), await mandatoryKeys(extras, a(Arg.Mandatory)))
      : [];
  const size = (self: number): FontAttributes => {
    const own = descriptors.get(self).values.get(DescriptorKey.Size);
    return own ? new Map([[DescriptorKey.Size, own]]) : new Map();
  };
  return {
    _CTFontDescriptorCreateMatchingFontDescriptors: async (a: GuestArguments) => {
      const faces = await matches(a);
      return faces.length
        ? service.retain(await extras.describe(faces, size(a(Arg.Descriptor))))
        : 0;
    },
    _CTFontDescriptorCreateMatchingFontDescriptor: async (a: GuestArguments) => {
      const [face] = await matches(a);
      const [found] = face ? items(await extras.describe([face], size(a(Arg.Descriptor)))) : [];
      return found ? service.retain(found) : 0;
    },
    /** Every font there is is here already, so nothing downloads. */
    _CTFontDescriptorMatchFontDescriptorsWithProgressHandler: async (a: GuestArguments) => {
      const wanted = items(a(Progress.Descriptors)),
        keys = await mandatoryKeys(extras, a(Progress.Mandatory)),
        found: Face[] = [];
      for (const each of wanted) {
        const [face] = await descriptors.matches(each, keys);
        if (face) found.push(face);
      }
      const parameters = service.retain(
        await descriptors.dictionary(
          new Map([["CTFontDescriptorMatchingResult", await extras.describe(found)]]),
        ),
      );
      const states = [
        Matching.DidBegin,
        found.length ? Matching.DidMatch : Matching.DidFail,
        Matching.DidFinish,
      ];
      for (const state of states)
        await replyLater(service, a(Progress.Block), () => [state, parameters]);
      service.later(async () => {
        await service.release(parameters);
      });
      return 1;
    },
  };
}
