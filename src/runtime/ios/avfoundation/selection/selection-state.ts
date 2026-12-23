import { boxAt, BoxFields } from "../../../audio/files/packets/mp4-boxes";
import { trackObjects } from "../asset";
import { hasCharacteristic } from "../characteristics";
import { MediaCharacteristic, MediaType } from "../constants";
import type { AvHost } from "../host";
import { Instances } from "../reading/instances";
import type { AssetState, AvRegistry, ItemState } from "../state";
import type { MediaLibrary } from "../timeline/library";
import type { TrackInfo } from "../track-probe";

/** Where the track header says which tracks stand in for one another. */
const GROUP_AT = { short: 34, wide: 46 } as const;
/** Text in files is left to the browser, which does not say what it does with it. */
const GROUPED: readonly string[] = [MediaCharacteristic.Audible];

export interface OptionState {
  readonly info: TrackInfo;
  readonly code: string;
}
export interface GroupState {
  readonly characteristic: string;
  /** AVMediaSelectionOption objects, which the group owns. */
  readonly options: readonly number[];
}

/** The option that plays when the app chooses none. */
const standardOption = (options: readonly OptionState[]): OptionState | undefined =>
  options.find(({ info }) => info.enabled) ?? options[0];

/** The tracks of a file of which only one is played at a time, by characteristic. */
export async function alternatives(
  { host, registry, library }: SelectionContext,
  asset: number,
): Promise<ReadonlyMap<string, readonly OptionState[]>> {
  const found = new Map<string, OptionState[]>(),
    state = registry.assets.get(asset),
    movie = state && (await library.movie(state.source));
  if (!movie) return found;
  const infos = (await trackObjects(host, registry, asset)).flatMap(
    (track) => registry.tracks.get(track)?.info ?? [],
  );
  for (const characteristic of GROUPED) {
    const groups = new Map<number, OptionState[]>();
    for (const info of infos.filter((entry) =>
      hasCharacteristic(entry.mediaType, characteristic),
    )) {
      const track = movie.tracks.find(({ id }) => id === info.id),
        header = new BoxFields(track && boxAt(track.box, "tkhd")),
        group = track && header.half(header.version === 1 ? GROUP_AT.wide : GROUP_AT.short);
      if (!group) continue;
      const members = groups.get(group) ?? [];
      members.push({ info, code: track.description.name });
      groups.set(group, members);
    }
    const [options] = [...groups.values()].filter(({ length }) => length > 1);
    if (options) found.set(characteristic, options);
  }
  return found;
}
export interface SelectionContext {
  readonly host: AvHost;
  readonly registry: AvRegistry;
  readonly library: MediaLibrary;
}

/** The AVMediaSelectionGroup objects of an app and what its items play of them. */
export class Selections {
  readonly options = new Instances<OptionState>("AVMediaSelectionOption");
  readonly groups = new Instances<GroupState>("AVMediaSelectionGroup");
  readonly #made = new WeakMap<AssetState, Map<string, number>>();
  constructor(private readonly context: SelectionContext) {}

  /** The group of an asset, which lives as long as the asset; zero without alternatives. */
  async group(asset: number, characteristic: string): Promise<number> {
    const { host, registry } = this.context,
      state = registry.assets.get(asset),
      members = (await alternatives(this.context, asset)).get(characteristic);
    if (!state || !members) return 0;
    const made = this.#made.get(state) ?? new Map<string, number>(),
      known = made.get(characteristic);
    if (known) return known;
    const options = members.map((member) =>
        this.options.add(host.alloc(host.classNamed("AVMediaSelectionOption")), member),
      ),
      group = host.alloc(host.classNamed("AVMediaSelectionGroup"));
    this.groups.add(group, { characteristic, options });
    made.set(characteristic, group);
    this.#made.set(state, made);
    state.owned.push(group);
    return group;
  }
  /** The option an item plays: the chosen one, or the first that the file has switched on. */
  selected(item: ItemState, group: number): number {
    const state = this.groups.find(group);
    if (!state) return 0;
    const chosen = item.selected.get(state.characteristic);
    const id =
      chosen ?? standardOption(state.options.map((option) => this.options.get(option)))?.info.id;
    return state.options.find((option) => this.options.get(option).info.id === id) ?? 0;
  }
}

/** What an item leaves out: tracks that are switched off, and alternatives that are not chosen. */
export async function silencedTracks(
  context: SelectionContext,
  item: ItemState,
): Promise<{ readonly tracks: ReadonlySet<number>; readonly changed: boolean }> {
  const tracks = new Set<number>(),
    states = item.tracks.flatMap((track) => context.registry.itemTracks.get(track) ?? []);
  for (const { assetTrack, enabled } of states) {
    const info = context.registry.tracks.get(assetTrack)?.info;
    // Without any picture the video track stays, and is not shown.
    if (info && !enabled && !(info.mediaType === MediaType.Video && item.media.pictureOff))
      tracks.add(info.id);
  }
  let changed = tracks.size > 0;
  for (const [characteristic, options] of await alternatives(context, item.asset)) {
    const standard = standardOption(options)?.info.id,
      chosen = item.selected.get(characteristic) ?? standard;
    if (chosen !== standard) changed = true;
    for (const { info } of options) if (info.id !== chosen) tracks.add(info.id);
  }
  return { tracks, changed };
}
