import type { Diagnostic } from "../package/ipa";
import type { ServiceHost } from "../services/host";
import { DISPLAY_INTERVAL_MS } from "../uikit/application/display-refresh";
import type { BrowserPad, BrowserPads } from "./browser-pads";
import { GcClass, GcNotification } from "./constants";
import { Controller } from "./controller";
import { Discovery } from "./discovery";
import type { ControllerObjects } from "./objects";
import { hasSticks, readStandard, STANDARD_MAPPING, startPressed, used } from "./standard-layout";
import { vendorName } from "./vendor-name";

/** How early a nested run loop, which turns more often than the display, may read again. */
const EARLY_MS = 1;

interface Connection {
  readonly pad: BrowserPad;
  readonly controller: Controller;
}
/** The connected controllers, moved forward by the main run loop. */
export class Controllers {
  readonly discovery: Discovery;
  /** By the browser's index, in the order they connected. */
  readonly #connections = new Map<number, Connection>();
  /** Controllers in the list whose notification is still to come. */
  readonly #unannounced = new Set<Connection>();
  /** The controller that is leaving; it goes on in the next turn if one of its handlers throws. */
  #leaving: Connection | undefined;
  #busy = false;
  #pumped = -Infinity;
  constructor(
    private readonly host: ServiceHost,
    private readonly objects: ControllerObjects,
    private readonly pads: BrowserPads,
    private readonly diagnostic: Diagnostic,
    /** Called for each frame in which the player uses a controller. */
    private readonly onUse: () => void,
  ) {
    this.discovery = new Discovery(objects);
  }
  /** The controllers the app knows about; none until its run loop has started. */
  get connected(): readonly number[] {
    return [...this.#connections.values()].map(({ controller }) => controller.pointer);
  }
  start(): void {
    this.pads.start();
  }
  close(): void {
    this.pads.stop();
    this.#connections.clear();
    this.#unannounced.clear();
    this.#leaving = undefined;
  }
  /** One turn of the main run loop, where handlers and notifications may run. */
  pump(active: boolean, now = performance.now()): Promise<void> | undefined {
    if (!active || this.#busy || this.pads.hidden) return undefined;
    return this.#connections.size || this.pads.pending || this.discovery.active
      ? this.#pump(now)
      : undefined;
  }
  async #pump(now: number): Promise<void> {
    this.#busy = true;
    this.#pumped = now;
    try {
      if (this.pads.pending || this.#leaving || this.#unannounced.size) await this.#accept();
      if (this.#connections.size) await this.#read();
      await this.discovery.pump(now);
    } finally {
      this.#busy = false;
    }
  }
  pumpNested(now = performance.now()): Promise<void> | undefined {
    return now - this.#pumped >= DISPLAY_INTERVAL_MS - EARLY_MS ? this.pump(true, now) : undefined;
  }
  async #accept(): Promise<void> {
    await this.#leave();
    await this.#takeEvents();
    this.pads.recover([...this.#connections.values()].map(({ pad }) => pad));
    await this.#takeEvents();
    for (const connection of this.#unannounced) {
      this.#unannounced.delete(connection);
      await this.host.post(GcNotification.Connected, connection.controller.pointer);
    }
  }
  /** A handler may throw, so an event stays in the queue until all of it is done. */
  async #takeEvents(): Promise<void> {
    for (let event = this.pads.next; event; event = this.pads.next) {
      const { connected, pad } = event,
        known = this.#connections.get(pad.index),
        same = connected && known?.pad.id === pad.id;
      if (known && !same) {
        this.#leaving = known;
        await this.#leave();
      }
      this.pads.finish();
      if (connected && !same) this.#connect(pad);
    }
  }
  #connect(pad: BrowserPad): void {
    if (pad.mapping !== STANDARD_MAPPING) {
      this.diagnostic("warn", "input", "A controller has no standard button layout", {
        id: pad.id,
      });
      return;
    }
    const kinds = { gamepad: true, extended: hasSticks(pad) },
      pointer = this.host.alloc(this.host.classNamed(GcClass.Controller)),
      controller = new Controller(pointer, kinds, vendorName(pad.id)),
      connection = { pad, controller };
    this.objects.controllers.set(pointer, controller);
    this.#connections.set(pad.index, connection);
    this.#unannounced.add(connection);
  }
  /** Lets go of what the player held, then tells the app if it knows the controller. */
  async #leave(): Promise<void> {
    if (!this.#leaving) return;
    const { pad, controller } = this.#leaving,
      announced = !this.#unannounced.delete(this.#leaving);
    controller.next.fill(0);
    if (announced) await this.#move(controller);
    this.#leaving = undefined;
    this.#connections.delete(pad.index);
    try {
      if (announced) await this.host.post(GcNotification.Disconnected, controller.pointer);
    } finally {
      await this.host.release(controller.pointer);
    }
  }
  async #read(): Promise<void> {
    const pads = this.pads.read() ?? [];
    for (const [index, { controller }] of [...this.#connections]) {
      const pad = pads.find((candidate) => candidate?.index === index);
      if (pad) readStandard(pad, controller.next);
      else controller.next.fill(0);
      if (pad && used(pad, controller.counted)) this.onUse();
      this.host.retain(controller.pointer);
      try {
        await this.#move(controller);
        const start = !!pad && startPressed(pad),
          pressed = start && controller.startHeld === false;
        controller.startHeld = start;
        if (pressed) await this.objects.call(controller.paused, [controller.pointer]);
      } finally {
        await this.host.release(controller.pointer);
      }
    }
  }
  /** Every element has its new value before the first handler runs. */
  async #move({ values, next, profiles }: Controller): Promise<void> {
    if (next.every((value, index) => value === values[index])) return;
    values.set(next);
    const changes = profiles.map((profile) => ({ profile, changes: profile.update(values) }));
    for (const change of changes) await this.objects.deliver(change.profile, change.changes);
  }
}
