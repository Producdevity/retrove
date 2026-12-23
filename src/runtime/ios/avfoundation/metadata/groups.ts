import { Argument } from "../../objc/host";
import { structureMethod } from "../../uikit/host";
import type { ReadingContext } from "../reading/context";
import { spanArgument } from "../reading/guest-values";
import { Instances, releaseAll, replace } from "../reading/instances";
import { writeTimeRange } from "../time";
import type { Span } from "../timeline/timeline";

const GROUP = "AVTimedMetadataGroup";
const MUTABLE_GROUP = "AVMutableTimedMetadataGroup";

/** AVTimedMetadataGroup: items for a part of the media. */
export function installMetadataGroups({ host, maker }: ReadingContext): void {
  const { host: media } = maker.media;
  const states = new Instances<{ items: number; span: Span }>(GROUP),
    copyOf = (items: number) => host.retain(host.array(items ? media.items(items) : []));
  host.method(GROUP, false, "initWithItems:timeRange:", (self, args) =>
    states.add(self, { items: copyOf(args(Argument.First)), span: spanArgument(args, 1) }),
  );
  const copy = (name: string) => (self: number) => {
    const { items, span } = states.get(self),
      made = host.alloc(host.classNamed(name));
    return states.add(made, { items: host.retain(items), span });
  };
  host.method(GROUP, false, "copyWithZone:", copy(GROUP));
  host.method(GROUP, false, "mutableCopyWithZone:", copy(MUTABLE_GROUP));
  host.method(GROUP, false, "items", (self) => states.get(self).items);
  host.structure(
    GROUP,
    false,
    "timeRange",
    structureMethod((self, _args, destination) => {
      const { span } = states.get(self);
      writeTimeRange(host, destination, span.start, span.duration);
    }),
  );
  host.method(MUTABLE_GROUP, false, "setItems:", async (self, args) => {
    const state = states.get(self),
      list = copyOf(args(Argument.First));
    await replace(host, state.items, list, (kept) => (state.items = kept));
    await host.release(list);
  });
  host.method(MUTABLE_GROUP, false, "setTimeRange:", (self, args) => {
    states.get(self).span = spanArgument(args, 0);
  });
  host.method(GROUP, false, "dealloc", async (self) => {
    const state = states.take(self);
    if (state) await releaseAll(host, [state.items]);
    host.destroy(self);
  });
}
