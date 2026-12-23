import { QuartzTable } from "../../graphics/core-graphics/quartz-table";
import type { Face } from "../../graphics/core-text/faces";
import { quartzTypeId } from "../abi/type-ids";
import type { GuestArguments } from "../objc/host";
import type { GuestFunctions } from "../objc/runtime-functions";
import type { CoreTextExtras } from "./context";

interface FontCollection {
  /** The faces the collection was made with. */
  readonly faces: readonly Face[];
}
const Sort = { Collection: 0, Compare: 1, Context: 2 } as const;
const HALF = 0.5;

/** CTFontCollection: the fonts that fit some descriptors. */
export function collectionFunctions(extras: CoreTextExtras): GuestFunctions {
  const { service, descriptors, items, graphics, access, call } = extras;
  const collections = new QuartzTable<FontCollection>(access().platform.memory);
  graphics().parts.addTable(collections, "CTFontCollection");
  const matching = async (array: number): Promise<Face[]> => {
    const faces = new Set<Face>();
    for (const descriptor of array ? items(array) : [])
      if (descriptors.has(descriptor))
        for (const face of await descriptors.matches(descriptor, new Set())) faces.add(face);
    return [...faces];
  };
  const list = async (faces: readonly Face[]) =>
    faces.length ? service.retain(await extras.describe(faces)) : 0;
  /** A stable sort that waits for the app's comparisons. */
  const sorted = async (
    values: readonly number[],
    compare: (first: number, second: number) => Promise<number>,
  ): Promise<number[]> => {
    if (values.length <= 1) return [...values];
    const middle = Math.floor(values.length * HALF);
    const left = await sorted(values.slice(0, middle), compare),
      right = await sorted(values.slice(middle), compare),
      merged: number[] = [];
    while (left.length && right.length) {
      const [first = 0] = left,
        [second = 0] = right;
      const from = (await compare(first, second)) > 0 ? right : left;
      merged.push(from.shift() ?? 0);
    }
    return [...merged, ...left, ...right];
  };
  return {
    _CTFontCollectionGetTypeID: () => quartzTypeId("CTFontCollection"),
    _CTFontCollectionCreateFromAvailableFonts: async () =>
      collections.add({ faces: await descriptors.faces() }),
    _CTFontCollectionCreateWithFontDescriptors: async (a: GuestArguments) =>
      collections.add({ faces: await matching(a(0)) }),
    _CTFontCollectionCreateCopyWithFontDescriptors: async (a: GuestArguments) => {
      const original = collections.get(a(0));
      if (!original) return 0;
      const added = await matching(a(1));
      return collections.add({ faces: [...new Set([...original.faces, ...added])] });
    },
    _CTFontCollectionCreateMatchingFontDescriptors: (a: GuestArguments) =>
      list(collections.get(a(0))?.faces ?? []),
    _CTFontCollectionCreateMatchingFontDescriptorsSortedWithCallback: async (a: GuestArguments) => {
      const faces = collections.get(a(Sort.Collection))?.faces ?? [];
      if (!faces.length) return 0;
      const made = items(await extras.describe(faces));
      const order = await sorted(
        made,
        async (first, second) =>
          Number(await call(a(Sort.Compare), [first, second, a(Sort.Context)])) | 0,
      );
      return service.retain(service.array(order));
    },
  };
}
