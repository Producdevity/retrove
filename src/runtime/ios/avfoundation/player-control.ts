import { ActionAtItemEnd, ItemStatus, PLAYER_FLAGS, PlayerStatus } from "./constants";
import type { AvHost } from "./host";
import type { ItemChange, ItemMedia } from "./item-media";
import { TimeObservers } from "./observers";
import type { AvRegistry } from "./state";

interface Registration {
  /** The block this registration calls, copied until the observer is removed. */
  readonly block: number;
  readonly id: number;
}

/** One AVPlayer or AVQueuePlayer: its queue, rate and the current item's playback. */
export class PlayerControl {
  queue: number[] = [];
  /** What apps see: it changes only inside will/didChangeValue. */
  rate = 0;
  status: number;
  error = 0;
  volume = 1;
  muted = false;
  action: number;
  readonly observers = new TimeObservers(() => this.media?.seconds ?? 0);
  readonly registrations = new Map<number, Registration>();
  /** Stored properties apps set, by key. */
  readonly flags = new Map<string, boolean>(PLAYER_FLAGS.map(({ key, initial }) => [key, initial]));
  /** Retained objects apps stored on the player, by key. */
  readonly objects = new Map<string, number>();
  /** Ends each preroll that has not finished, with whether it did. */
  readonly prerolls = new Set<(finished: boolean) => void>();
  readonly #listeners = new Set<() => void>();
  /** The rate to play at once the current item can. */
  #wanted = 0;
  #unbind: (() => void) | undefined;

  constructor(
    private readonly self: number,
    private readonly host: AvHost,
    private readonly registry: AvRegistry,
    readonly queued: boolean,
  ) {
    this.action = queued ? ActionAtItemEnd.Advance : ActionAtItemEnd.Pause;
    this.status = PlayerStatus.ReadyToPlay;
  }

  get current(): number {
    return this.queue[0] ?? 0;
  }
  get media(): ItemMedia | undefined {
    return this.registry.items.get(this.current)?.media;
  }

  /** Calls `listener` when the current item, or what it shows, changes. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async setRate(requested: number): Promise<void> {
    const rate = Number.isFinite(requested) && requested > 0 ? requested : 0;
    const { media } = this;
    if (rate > 0 && media?.atEnd) return;
    this.#wanted = rate;
    if (rate > 0) media?.play(rate);
    else media?.pause();
    await this.#publishRate(rate);
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0));
    if (this.media) this.media.surface.volume = this.volume;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.media) this.media.surface.muted = muted;
  }

  /** Replaces the queue: the player keeps its items alive until they leave it. */
  async setQueue(next: number[]): Promise<void> {
    const previous = this.queue;
    for (const item of next) if (!previous.includes(item)) this.host.retain(item);
    const removed = previous.filter((item) => !next.includes(item));
    if (previous[0] === next[0]) this.queue = next;
    else
      await this.host.changeValue(this.self, "currentItem", () => {
        this.queue = next;
        this.#bind();
      });
    for (const item of removed) await this.host.release(item);
  }

  async advance(): Promise<void> {
    const rest = this.queue.slice(1);
    await this.setQueue(rest);
    if (rest.length === 0) {
      this.#wanted = 0;
      await this.#publishRate(0);
    }
  }

  async close(): Promise<void> {
    this.#unbind?.();
    for (const finish of [...this.prerolls]) finish(false);
    for (const object of this.objects.values()) await this.host.release(object);
    this.objects.clear();
    this.observers.close();
    this.#listeners.clear();
    for (const { block } of this.registrations.values()) await this.host.releaseBlock(block);
    this.registrations.clear();
    for (const item of this.queue) await this.host.release(item);
    this.queue = [];
    await this.host.release(this.error);
  }

  #bind(): void {
    this.#unbind?.();
    this.#unbind = undefined;
    this.observers.stopped();
    const { media } = this;
    if (media) {
      this.#unbind = media.subscribe((change) => this.#changed(media, change));
      media.surface.volume = this.volume;
      if (this.muted) media.surface.muted = true;
      if (this.#wanted > 0 && !media.atEnd) media.play(this.#wanted);
    }
    this.#sync();
    this.#notify();
  }

  #changed(media: ItemMedia, change: ItemChange): void {
    if (change === "playing") this.observers.started();
    else if (change === "paused") {
      if (!media.atEnd) this.observers.stopped();
    } else if (change === "seeked") this.observers.jumped();
    else if (change === "ended") {
      this.observers.stopped();
      this.host.later(() => this.#finished(media));
    } else if (change === "failedToEnd") this.host.later(() => this.#stopped(media));
    else if (change === "status") this.#sync();
    this.#notify();
  }

  async #finished(media: ItemMedia): Promise<void> {
    if (media !== this.media) return;
    if (this.action === ActionAtItemEnd.None) return;
    if (this.action === ActionAtItemEnd.Advance && this.queued) await this.advance();
    else {
      this.#wanted = 0;
      await this.#publishRate(0);
    }
  }

  async #stopped(media: ItemMedia): Promise<void> {
    if (media !== this.media) return;
    this.#wanted = 0;
    await this.#publishRate(0);
  }

  #sync(): void {
    const item = this.registry.items.get(this.current);
    if (!item || item.media.status === ItemStatus.Unknown) return;
    const status =
      item.media.status === ItemStatus.Failed ? PlayerStatus.Failed : PlayerStatus.ReadyToPlay;
    if (status === this.status) return;
    this.host.later(async () => {
      await this.host.changeValue(this.self, "status", () => {
        this.status = status;
        if (status === PlayerStatus.Failed && item.error) this.error = this.host.retain(item.error);
      });
    });
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  async #publishRate(rate: number): Promise<void> {
    if (rate === this.rate) return;
    await this.host.changeValue(this.self, "rate", () => {
      this.rate = rate;
    });
  }
}
