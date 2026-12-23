import { itemMovie } from "../composition/item-movie";
import { trackObjects } from "../asset";
import { MediaType } from "../constants";
import type { AvHost } from "../host";
import { readingContext } from "../reading/context";
import type { AvRegistry, ItemState } from "../state";

/** The last mix that each item was asked to play, so that a slow one does not replace it. */
const latest = new WeakMap<ItemState, number>();
/**
 * Plays an item with its audio mix. One volume for all tracks is the volume of the element;
 * anything else is mixed into another movie, which goes on where the first one was.
 */
export async function mixItem(host: AvHost, registry: AvRegistry, state: ItemState): Promise<void> {
  const context = readingContext(host, registry),
    mix = state.props.get("audioMix") ?? 0,
    turn = (latest.get(state) ?? 0) + 1,
    current = () => latest.get(state) === turn && !state.media.closed;
  latest.set(state, turn);
  const tracks = await trackObjects(host, registry, state.asset),
    layers = tracks
      .flatMap((track) => registry.tracks.get(track)?.info ?? [])
      .filter(({ mediaType }) => mediaType === MediaType.Audio)
      .map(({ id }) => context.mixes.track(mix, id));
  if (!current()) return;
  const [first] = layers,
    volume = first ? first.volume.constant : 1,
    even = layers.every((layer) => !layer.tap && layer.volume.constant === volume);
  // A page on an iPhone cannot set volumes, but there is nothing to set for full volume.
  if (even && volume !== undefined && (state.media.setGain(volume) || volume === 1)) {
    if (!state.media.remade) return;
    const own = await registry.asset(state.asset).source.href();
    if (current()) state.media.change(own, false);
    return;
  }
  const movie = await itemMovie(context, tracks, mix);
  if (!current()) return;
  if (!movie) {
    host.note("An audio mix needs a file of the app and is not heard");
    return;
  }
  state.media.setGain(1);
  state.media.change(URL.createObjectURL(movie), true);
}
