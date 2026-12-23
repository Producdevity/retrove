import type { AvRegistry, ItemState } from "../state";
import { Instances } from "../reading/instances";
import type { PictureFormat } from "../reading/make-samples";

export interface OutputState {
  /** Whether layers leave the pictures of the item to this output. */
  suppresses: boolean;
  /** The delegate, which is not retained, and the queue the app gave for it. */
  delegate: number;
  queue: number;
  /** Seconds ahead of its time that a legible output hands out text. */
  advance: number;
  /** A retained string, or zero. */
  resolution: number;
  readonly format: PictureFormat | undefined;
  /** The picture that the app took last, by its number in the video. */
  taken: number | undefined;
  /** Whether the delegate waits to hear of new pictures. */
  waiting: boolean;
}

/** The AVPlayerItemOutput objects of an app and the items they belong to. */
export class ItemOutputs {
  readonly states = new Instances<OutputState>("AVPlayerItemOutput");
  constructor(private readonly registry: AvRegistry) {}

  create(self: number, format?: PictureFormat): number {
    return this.states.add(self, {
      suppresses: false,
      delegate: 0,
      queue: 0,
      advance: 0,
      resolution: 0,
      format,
      taken: undefined,
      waiting: false,
    });
  }
  item(self: number): ItemState | undefined {
    for (const item of this.registry.items.values()) if (item.outputs.includes(self)) return item;
    return undefined;
  }
  /** Shows the pictures of an item in layers unless one of its outputs wants them alone. */
  refresh(item: ItemState): void {
    item.media.hidden = item.outputs.some((output) => this.states.find(output)?.suppresses);
  }
}
