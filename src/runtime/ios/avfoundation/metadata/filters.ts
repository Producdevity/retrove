import { Argument } from "../../objc/host";
import { pointerResult } from "../../objc/runtime-types";
import type { ReadingContext } from "../reading/context";
import { ITEM, NO_TIME } from "./item-state";
import type { ItemState } from "./item-state";
import { isPersonal, KeySpace } from "./tags";

const FILTER = "AVMetadataItemFilter";
const EMPTY: ItemState = {
  ...{ key: 0, value: 0, locale: 0, extraAttributes: 0 },
  keySpace: undefined,
  time: NO_TIME,
  duration: NO_TIME,
};

const language = (identifier: string): string => identifier.split(/[-_]/)[0]?.toLowerCase() ?? "";
/** The language without its region, in its shortest form. */
const canonical = (identifier: string): string => {
  const [name = ""] = Intl.getCanonicalLocales(language(identifier) || "und");
  return name;
};

/** The class methods that pick items out of an array, and the filter for sharing. */
export function installMetadataFilters({ host, maker, metadata }: ReadingContext): void {
  const { host: media } = maker.media;
  const pick = (
    selector: string,
    choose: (
      items: readonly { readonly item: number; readonly state: ItemState }[],
      second: number,
      third: number,
    ) => Promise<readonly number[]> | readonly number[],
  ): void =>
    host.method(ITEM, true, selector, async (_klass, args) => {
      const [list, second, third] = [
          args(Argument.First),
          args(Argument.Second),
          args(Argument.Third),
        ],
        items = (list ? media.items(list) : []).flatMap((item) => {
          const state = metadata.states.find(item);
          return state ? [{ item, state }] : [];
        });
      return host.array(await choose(items, second, third));
    });
  const localeName = async ({ locale }: ItemState): Promise<string | undefined> =>
    locale ? host.text(pointerResult(await host.send(locale, "localeIdentifier"))) : undefined;
  pick("metadataItemsFromArray:withKey:keySpace:", (items, key, space) => {
    const wanted = key ? metadata.keyText({ ...EMPTY, key }) : undefined,
      keySpace = space ? host.text(space) : undefined;
    return items
      .filter(({ state }) => {
        if (keySpace === KeySpace.Common)
          return wanted === undefined
            ? metadata.commonKey(state) !== undefined
            : metadata.commonKey(state) === wanted;
        return (
          (keySpace === undefined || state.keySpace === keySpace) &&
          (wanted === undefined || metadata.keyText(state) === wanted)
        );
      })
      .map(({ item }) => item);
  });
  pick("metadataItemsFromArray:withLocale:", async (items, locale) => {
    const wanted = await localeName({ ...EMPTY, locale }),
      found: number[] = [];
    for (const { item, state } of items) if ((await localeName(state)) === wanted) found.push(item);
    return found;
  });
  pick(
    "metadataItemsFromArray:filteredAndSortedAccordingToPreferredLanguages:",
    async (items, languages) => {
      const wanted = (languages ? media.items(languages) : []).map((name) =>
          canonical(host.text(name)),
        ),
        found: { item: number; rank: number }[] = [];
      for (const { item, state } of items) {
        const name = await localeName(state),
          rank = name === undefined ? wanted.length : wanted.indexOf(canonical(name));
        if (rank >= 0) found.push({ item, rank });
      }
      return found.sort((left, right) => left.rank - right.rank).map(({ item }) => item);
    },
  );
  pick("metadataItemsFromArray:filteredByMetadataItemFilter:", (items, filter) =>
    items
      .filter(({ state }) => {
        const key = metadata.keyText(state);
        return !filter || !state.keySpace || !key || !isPersonal(state.keySpace, key);
      })
      .map(({ item }) => item),
  );
  host.method(FILTER, true, "metadataItemFilterForSharing", () =>
    host.autorelease(host.alloc(host.classNamed(FILTER))),
  );
}
