import type { AvHost } from "../host";
import type { ItemState } from "../state";
import { ticks } from "../timeline/timeline";

const PROPERTY = "timebase";
/** Fine enough for the time of any picture or sound. */
const TIMESCALE = 1_000_000;
const EVENTS = ["playing", "pause", "waiting", "seeked", "ratechange", "ended", "emptied"] as const;

/** The CMTimebase of an item, which shows the time of the media element against the host clock. */
export async function itemTimebase(host: AvHost, { media, props }: ItemState): Promise<number> {
  const known = props.get(PROPERTY);
  if (known) return known;
  const clocks = await host.media().clocks.get(),
    { surface } = media,
    timebase = props.get(PROPERTY) ?? clocks.createTimebase(clocks.hostClock());
  props.set(PROPERTY, timebase);
  const follow = (moved: boolean) => {
    const runs = !surface.paused && !surface.ended && media.likelyToKeepUp,
      rate = runs ? surface.playbackRate : 0,
      anchor = ticks(Math.round(surface.currentTime * TIMESCALE), TIMESCALE);
    return clocks.change(
      timebase,
      (base, _now, masterAnchor) => Object.assign(base, { rate, anchor, masterAnchor }),
      moved,
    );
  };
  for (const name of EVENTS)
    surface.addEventListener(name, () => {
      if (props.get(PROPERTY) === timebase)
        host.later(async () => {
          if (props.get(PROPERTY) === timebase) await follow(name === "seeked");
        });
    });
  await follow(false);
  return timebase;
}
