import { tag } from "../../../audio/files/audio-file-format";
import { pointerResult } from "../../objc/runtime-types";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { hasCharacteristic } from "../characteristics";
import type { AvHost } from "../host";
import { readingContext } from "../reading/context";
import type { ReadingContext } from "../reading/context";
import { Instances, releaseAll } from "../reading/instances";
import type { AvRegistry, ItemState } from "../state";
import { alternatives } from "./selection-state";
import type { OptionState } from "./selection-state";

const GROUP = "AVMediaSelectionGroup";
const OPTION = "AVMediaSelectionOption";
const CRITERIA = "AVPlayerMediaSelectionCriteria";
const TRACK_KEY = "MediaSelectionOptionsPersistentID";
const ENGLISH = "en";

export const selectionGroup = (
  host: AvHost,
  registry: AvRegistry,
  asset: number,
  characteristic: string,
): Promise<number> => readingContext(host, registry).selections.group(asset, characteristic);

export async function selectionCharacteristics(
  host: AvHost,
  registry: AvRegistry,
  asset: number,
): Promise<number> {
  const found = await alternatives(readingContext(host, registry), asset);
  return host.array([...found.keys()].map((name) => host.constant(name)));
}
export const selectedOption = (
  host: AvHost,
  registry: AvRegistry,
  item: ItemState,
  group: number,
): number => readingContext(host, registry).selections.selected(item, group);

/** Notes the choice; false for a group that is not known. No option stands for the usual one. */
export function selectOption(
  host: AvHost,
  registry: AvRegistry,
  item: ItemState,
  { option, group }: { readonly option: number; readonly group: number },
): boolean {
  const { selections } = readingContext(host, registry),
    state = selections.groups.find(group);
  if (!state) return false;
  if (state.options.includes(option))
    item.selected.set(state.characteristic, selections.options.get(option).info.id);
  else item.selected.delete(state.characteristic);
  return true;
}

/** The short code of a language where it has one, as iOS names it. */
const languageTag = ({ info }: OptionState): string =>
  Intl.getCanonicalLocales(info.language)[0] ?? info.language;
function languageName(option: OptionState, locale: string): string {
  const names = new Intl.DisplayNames([locale], { type: "language" });
  return names.of(languageTag(option)) ?? option.info.language;
}

function installOptions({ host, maker, selections }: ReadingContext): void {
  const { options } = selections,
    { foundation } = maker.media.host;
  const method = (selector: string, value: (option: OptionState, argument: number) => number) =>
    host.method(OPTION, false, selector, (self, args) =>
      value(options.get(self), args(Argument.First)),
    );
  method("mediaType", ({ info }) => host.constant(info.mediaType));
  method("mediaSubTypes", ({ code }) => host.array([foundation.number(tag(code))]));
  method("hasMediaCharacteristic:", ({ info }, characteristic) =>
    Number(hasCharacteristic(info.mediaType, host.text(characteristic))),
  );
  method("isPlayable", () => 1);
  method("extendedLanguageTag", (option) => host.string(languageTag(option)));
  method("displayName", (option) => host.string(languageName(option, ENGLISH)));
  host.method(OPTION, false, "locale", async (self) => {
    const name = host.string(languageTag(options.get(self)));
    return pointerResult(
      await host.send(host.classNamed("NSLocale"), "localeWithLocaleIdentifier:", [name]),
    );
  });
  host.method(OPTION, false, "displayNameWithLocale:", async (self, args) => {
    const locale = args(Argument.First),
      name = locale && host.text(pointerResult(await host.send(locale, "localeIdentifier"))),
      tagged = name ? name.replaceAll("_", "-") : ENGLISH;
    return host.string(languageName(options.get(self), tagged));
  });
  for (const name of ["commonMetadata", "availableMetadataFormats", "metadataForFormat:"])
    method(name, () => host.array([]));
  method("associatedMediaSelectionOptionInMediaSelectionGroup:", () => 0);
  method("propertyList", ({ info }) => foundation.property({ [TRACK_KEY]: info.id }));
  host.method(OPTION, false, "dealloc", (self) => {
    options.take(self);
    host.destroy(self);
  });
}

function installGroups({ host, maker, selections }: ReadingContext): void {
  const { groups, options } = selections,
    objects = maker.media.host;
  host.method(GROUP, false, "options", (self) => host.array(groups.get(self).options));
  host.method(GROUP, false, "allowsEmptySelection", () => 0);
  host.method(GROUP, false, "mediaSelectionOptionWithPropertyList:", (self, args) => {
    const list = args(Argument.First),
      wanted = list
        ? objects.pairs(list).find(([key]) => objects.text(key) === TRACK_KEY)?.[1]
        : undefined,
      id = wanted && objects.foundation.unbox(wanted);
    return groups.get(self).options.find((option) => options.get(option).info.id === id) ?? 0;
  });
  host.method(GROUP, false, "dealloc", async (self) => {
    await releaseAll(host, groups.take(self)?.options ?? []);
    host.destroy(self);
  });
  const filter = (
    selector: string,
    keep: (option: OptionState, wanted: readonly string[]) => boolean,
  ) =>
    host.method(GROUP, true, selector, (_, args) => {
      const [list, names] = [args(Argument.First), args(Argument.Second)],
        wanted = names ? objects.items(names).map((name) => host.text(name)) : [];
      return host.array(
        (list ? objects.items(list) : []).filter((entry) => keep(options.get(entry), wanted)),
      );
    });
  const fits = ({ info }: OptionState, wanted: readonly string[]) =>
    wanted.every((characteristic) => hasCharacteristic(info.mediaType, characteristic));
  filter("mediaSelectionOptionsFromArray:withMediaCharacteristics:", fits);
  filter(
    "mediaSelectionOptionsFromArray:withoutMediaCharacteristics:",
    ({ info }, wanted) => !wanted.some((entry) => hasCharacteristic(info.mediaType, entry)),
  );
  host.method(GROUP, true, "playableMediaSelectionOptionsFromArray:", (_, args) =>
    args(Argument.First),
  );
  host.method(GROUP, true, "mediaSelectionOptionsFromArray:withLocale:", async (_, args) => {
    const [list, locale] = [args(Argument.First), args(Argument.Second)],
      name = locale ? host.text(pointerResult(await host.send(locale, "localeIdentifier"))) : "",
      language = name.split(/[-_]/)[0];
    return host.array(
      (list ? objects.items(list) : []).filter(
        (entry) => languageTag(options.get(entry)) === language,
      ),
    );
  });
  host.method(
    GROUP,
    true,
    "mediaSelectionOptionsFromArray:filteredAndSortedAccordingToPreferredLanguages:",
    (_, args) => {
      const [list, names] = [args(Argument.First), args(Argument.Second)],
        entries = list ? [...objects.items(list)] : [],
        wanted = names ? objects.items(names).map((name) => host.text(name).split("-")[0]) : [];
      return host.array(
        wanted.flatMap((language) =>
          entries.filter((entry) => languageTag(options.get(entry)) === language),
        ),
      );
    },
  );
}

/** Criteria are kept for the app; every option that could be chosen is in the item's hands. */
function installCriteria({ host }: ReadingContext): void {
  const states = new Instances<{ languages: number; characteristics: number }>(CRITERIA);
  const method = (selector: string, implementation: HostMethod) =>
    host.method(CRITERIA, false, selector, implementation);
  method("initWithPreferredLanguages:preferredMediaCharacteristics:", (self, args) => {
    const [languages, characteristics] = [args(Argument.First), args(Argument.Second)];
    return states.add(self, {
      languages: languages && host.retain(languages),
      characteristics: characteristics && host.retain(characteristics),
    });
  });
  method("preferredLanguages", (self) => states.get(self).languages);
  method("preferredMediaCharacteristics", (self) => states.get(self).characteristics);
  method("dealloc", async (self) => {
    const state = states.take(self);
    if (state) await releaseAll(host, [state.languages, state.characteristics]);
    host.destroy(self);
  });
}

/** AVMediaSelectionGroup and AVMediaSelectionOption: tracks that stand in for one another. */
export function installSelections(context: ReadingContext): void {
  installOptions(context);
  installGroups(context);
  installCriteria(context);
}
