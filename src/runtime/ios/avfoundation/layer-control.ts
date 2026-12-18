import { MediaReadyState } from "../media/movie-loading";
import { GRAVITY_FIT, Gravity, ItemStatus } from "./constants";
import type { AvHost } from "./host";
import type { AvRegistry, LayerState } from "./state";

/** The state of AVPlayerLayers: which player each shows, how, and whether a picture is ready. */
export class LayerControl {
  constructor(
    private readonly host: AvHost,
    private readonly registry: AvRegistry,
  ) {}

  state(self: number): LayerState {
    let found = this.registry.layers.get(self);
    if (!found) {
      found = { player: 0, gravity: Gravity.ResizeAspect, ready: false, unsubscribe: undefined };
      this.registry.layers.set(self, found);
    }
    return found;
  }

  media(self: number) {
    return this.registry.players.get(this.state(self).player)?.media;
  }

  /** Whether the layer has a decoded frame to show. */
  ready(self: number): boolean {
    const media = this.media(self);
    return (
      media?.status === ItemStatus.ReadyToPlay &&
      media.surface.readyState >= MediaReadyState.CurrentData &&
      media.surface.videoWidth > 0
    );
  }

  /** Applies the gravity to the element and publishes readyForDisplay when it changed. */
  refresh(self: number): void {
    const layer = this.state(self);
    const surface = this.media(self)?.surface;
    if (surface) surface.style.objectFit = GRAVITY_FIT[layer.gravity] ?? "";
    if (this.ready(self) === layer.ready) return;
    this.host.later(async () => {
      if (this.registry.layers.get(self) !== layer || this.ready(self) === layer.ready) return;
      await this.host.changeValue(self, "readyForDisplay", () => {
        layer.ready = this.ready(self);
      });
    });
  }

  async attach(self: number, player: number): Promise<void> {
    const layer = this.state(self);
    if (layer.player === player) return;
    layer.unsubscribe?.();
    const previous = layer.player;
    layer.player = player ? this.host.retain(player) : 0;
    layer.unsubscribe = this.registry.players.get(player)?.subscribe(() => this.refresh(self));
    this.refresh(self);
    if (previous) await this.host.release(previous);
  }

  async remove(self: number): Promise<void> {
    const layer = this.registry.layers.get(self);
    this.registry.layers.delete(self);
    layer?.unsubscribe?.();
    if (layer?.player) await this.host.release(layer.player);
  }
}
