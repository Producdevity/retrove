import type { Diagnostic } from "../package/ipa";
import type { ServiceHost } from "../services/host";
import { DISPLAY_INTERVAL_MS } from "../uikit/application/display-refresh";
import type { BrowserPad, BrowserPads } from "./browser-pads";
import { GcClass, GcNotification } from "./constants";
import { Controller } from "./controller";
import { Discovery } from "./discovery";
import type { ControllerObjects } from "./objects";
import { hasSticks, readStandard, STANDARD_MAPPING, startPressed } from "./standard-layout";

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
  #busy = false;
  #pumped = -Infinity;
  constructor(
    private readonly host: ServiceHost,
    private readonly objects: ControllerObjects,
    private readonly pads: BrowserPads,
    private readonly diagnostic: Diagnostic,
  ) {
    this.discovery = new Discovery(objects);
    host.onForeground(() => pads.rescan());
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
  }
  /** One turn of the main run loop, where handlers and notifications may run. */
  async pump(active: boolean, now = performance.now()): Promise<void> {
    if (!active || this.#busy) return;
    if (!this.#connections.size && !this.pads.pending && !this.discovery.active) return;
    this.#busy = true;
    this.#pumped = now;
    try {
      if (this.pads.pending) await this.#accept();
      if (this.#connections.size) await this.#read();
      await this.discovery.pump(now);
    } finally {
      this.#busy = false;
    }
  }
  async pumpNested(now = performance.now()): Promise<void> {
    if (now - this.#pumped >= DISPLAY_INTERVAL_MS - EARLY_MS) await this.pump(true, now);
  }
  async #accept(): Promise<void> {
    const added = new Set<Connection>();
    for (const { connected, pad } of this.pads.take()) {
      const known = this.#connections.get(pad.index);
      if (connected && known?.pad.id === pad.id) continue;
      if (known && added.delete(known)) await this.#drop(known);
      else if (known) await this.#disconnect(known);
      const connection = connected ? this.#connect(pad) : undefined;
      if (connection) added.add(connection);
    }
    for (const { controller } of added)
      await this.host.post(GcNotification.Connected, controller.pointer);
  }
  #connect(pad: BrowserPad): Connection | undefined {
    if (pad.mapping !== STANDARD_MAPPING) {
      this.diagnostic("warn", "input", "A controller has no standard button layout", {
        id: pad.id,
      });
      return undefined;
    }
    const pointer = this.host.alloc(this.host.classNamed(GcClass.Controller)),
      controller = new Controller(pointer, { gamepad: true, extended: hasSticks(pad) }),
      connection = { pad, controller };
    this.objects.controllers.set(pointer, controller);
    this.#connections.set(pad.index, connection);
    return connection;
  }
  async #drop({ pad, controller }: Connection): Promise<void> {
    this.#connections.delete(pad.index);
    await this.host.release(controller.pointer);
  }
  /** Lets go of what the player held, then tells the app. */
  async #disconnect(connection: Connection): Promise<void> {
    const { pad, controller } = connection;
    controller.next.fill(0);
    await this.#move(controller);
    this.#connections.delete(pad.index);
    await this.host.post(GcNotification.Disconnected, controller.pointer);
    await this.host.release(controller.pointer);
  }
  async #read(): Promise<void> {
    const pads = this.pads.read();
    for (const [index, { controller }] of [...this.#connections]) {
      const pad = pads.find((candidate) => candidate?.index === index);
      if (pad) readStandard(pad, controller.next);
      else controller.next.fill(0);
      this.host.retain(controller.pointer);
      try {
        await this.#move(controller);
        const start = !!pad && startPressed(pad),
          pressed = start && !controller.startHeld;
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
