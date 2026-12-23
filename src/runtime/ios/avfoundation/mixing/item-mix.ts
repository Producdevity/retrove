import { silencedTracks } from "../selection/selection-state";
import { itemMovie } from "../composition/item-movie";
import { trackObjects } from "../asset";
import { MediaType } from "../constants";
import type { AvHost } from "../host";
import { readingContext } from "../reading/context";
import type { AvRegistry, ItemState } from "../state";

/** Plays an item as its audio mix and tracks want, for which another movie may have to be made. */
export function renderItem(host: AvHost, registry: AvRegistry, state: ItemState): void {
  mixItem(host, registry, state).catch((error: unknown) =>
    host.note("An item cannot be mixed", error),
  );
}

/** Whether some of the pictures are left out. */
const pictureChanged = (registry: AvRegistry, tracks: number[], all: number[]): boolean =>
  all.some(
    (track) =>
      !tracks.includes(track) && registry.tracks.get(track)?.info.mediaType === MediaType.Video,
  );
/** The last mix that each item was asked to play, so that a slow one does not replace it. */
const latest = new WeakMap<ItemState, number>();
/**
 * Plays an item with its audio mix and the tracks that the app wants. One volume for all tracks is
 * the volume of the element; anything else is mixed into another movie, which goes on where the
 * first one was.
 */
async function mixItem(host: AvHost, registry: AvRegistry, state: ItemState): Promise<void> {
  const context = readingContext(host, registry),
    mix = state.props.get("audioMix") ?? 0,
    turn = (latest.get(state) ?? 0) + 1,
    current = () => latest.get(state) === turn && !state.media.closed;
  latest.set(state, turn);
  const silenced = await silencedTracks(context, state),
    all = await trackObjects(host, registry, state.asset),
    tracks = all.filter((track) => !silenced.tracks.has(registry.tracks.get(track)?.info.id ?? 0)),
    layers = tracks
      .flatMap((track) => registry.tracks.get(track)?.info ?? [])
      .filter(({ mediaType }) => mediaType === MediaType.Audio)
      .map(({ id }) => context.mixes.track(mix, id));
  if (!current()) return;
  const sounds = all.some(
    (track) => registry.tracks.get(track)?.info.mediaType === MediaType.Audio,
  );
  state.media.sound.setSilent(sounds && !layers.length);
  if (sounds && !layers.length && !pictureChanged(registry, tracks, all)) return;
  const [first] = layers,
    volume = first ? first.volume.constant : 1,
    even =
      !silenced.changed && layers.every((layer) => !layer.tap && layer.volume.constant === volume);
  // A page on an iPhone cannot set volumes, but there is nothing to set for full volume.
  if (even && volume !== undefined && (state.media.sound.setGain(volume) || volume === 1)) {
    if (!state.media.remade) return;
    const own = await registry.asset(state.asset).source.href();
    if (current()) state.media.change(own, false);
    return;
  }
  const movie = await itemMovie(context, tracks, mix);
  if (!current()) return;
  if (!movie) {
    host.note("Only a file of the app can be played with this audio mix or choice of tracks");
    return;
  }
  state.media.sound.setGain(1);
  state.media.change(URL.createObjectURL(movie), true);
}
