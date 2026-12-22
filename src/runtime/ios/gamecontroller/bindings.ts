import { floatBits } from "../abi/scalars";
import { Argument, type HostMethod } from "../objc/host";
import type { ServiceHost } from "../services/host";
import { GcClass, PLAYER_UNSET } from "./constants";
import { Controller } from "./controller";
import type { Controllers } from "./controllers";
import { DirectionPad, Input, type HandlerSlot } from "./elements";
import type { ControllerObjects } from "./objects";
import { EXTENDED_ELEMENTS, GAMEPAD_ELEMENTS, Profile } from "./profile";
import { decodeSnapshot, encodeSnapshot } from "./snapshot-data";

export interface SnapshotBytes {
  contents(data: number): Uint8Array;
  /** An autoreleased NSData. */
  data(bytes: Uint8Array): number;
}
const DIRECTIONS = ["xAxis", "yAxis", "up", "down", "left", "right"] as const;

/** The classes of the GameController framework in iOS 7.1. */
export class ControllerBindings {
  constructor(
    private readonly host: ServiceHost,
    private readonly objects: ControllerObjects,
    private readonly controllers: Controllers,
    private readonly bytes: SnapshotBytes,
  ) {}
  install(): void {
    this.#controllers();
    this.#elements();
    this.#profiles(GcClass.Gamepad, GcClass.GamepadSnapshot, false);
    this.#profiles(GcClass.Extended, GcClass.ExtendedSnapshot, true);
  }
  #method(className: string, selector: string, implementation: HostMethod): void {
    this.host.method(className, false, selector, implementation);
  }
  #handler(className: string, name: string, of: (self: number) => HandlerSlot): void {
    this.#method(className, name, (self) => of(self).block);
    this.#method(className, `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`, (self, args) =>
      this.objects.setHandler(of(self), args(Argument.First)),
    );
  }
  #controllers(): void {
    const { host, objects, controllers } = this,
      { discovery } = controllers;
    host.hostClass(GcClass.Controller, "NSObject");
    host.method(GcClass.Controller, true, "controllers", () => host.array(controllers.connected));
    host.method(
      GcClass.Controller,
      true,
      "startWirelessControllerDiscoveryWithCompletionHandler:",
      (_, args) => discovery.start(args(Argument.First), performance.now()),
    );
    host.method(GcClass.Controller, true, "stopWirelessControllerDiscovery", () =>
      discovery.stop(),
    );
    const of = (self: number): Controller => {
      let controller = objects.controllers.get(self);
      if (!controller) {
        controller = new Controller(self, { gamepad: false, extended: false });
        objects.controllers.set(self, controller);
      }
      return controller;
    };
    const profile = (self: number, extended: boolean) => {
      const found = of(self).profile(extended);
      return found ? objects.profile(found) : 0;
    };
    this.#handler(GcClass.Controller, "controllerPausedHandler", (self) => of(self).paused);
    this.#method(GcClass.Controller, "gamepad", (self) => profile(self, false));
    this.#method(GcClass.Controller, "extendedGamepad", (self) => profile(self, true));
    this.#method(GcClass.Controller, "vendorName", (self) => {
      const name = of(self).vendorName;
      return name ? host.string(name) : 0;
    });
    // A page cannot tell a controller that holds the device from another.
    this.#method(GcClass.Controller, "isAttachedToDevice", () => 0);
    this.#method(GcClass.Controller, "playerIndex", (self) => of(self).playerIndex);
    this.#method(GcClass.Controller, "setPlayerIndex:", (self, args) => {
      of(self).playerIndex = Math.max(PLAYER_UNSET, args(Argument.First) | 0);
    });
    this.#method(GcClass.Controller, "dealloc", async (self) => {
      await objects.forgetController(self);
      host.destroy(self);
    });
  }
  #elements(): void {
    const { host, objects } = this;
    const input = (self: number): Input => {
      const element = objects.elements.get(self);
      if (!(element instanceof Input)) throw new TypeError("Not an input of a controller");
      return element;
    };
    const pad = (self: number): DirectionPad => {
      const element = objects.elements.get(self);
      if (!(element instanceof DirectionPad)) throw new TypeError("Not a pad of a controller");
      return element;
    };
    host.hostClass(GcClass.Element, "NSObject");
    this.#method(GcClass.Element, "collection", (self) => {
      const element = objects.elements.get(self);
      return element instanceof Input ? (element.pad?.pointer ?? 0) : 0;
    });
    // Apple requires every element of these profiles to be analog.
    this.#method(GcClass.Element, "isAnalog", () => 1);
    this.#method(GcClass.Element, "dealloc", async (self) => {
      await objects.forgetElement(self);
      host.destroy(self);
    });
    for (const name of [GcClass.Axis, GcClass.Button]) {
      host.hostClass(name, GcClass.Element);
      this.#handler(name, "valueChangedHandler", (self) => input(self).changed);
      this.#method(name, "value", (self) => floatBits(input(self).value));
    }
    // Absent before iOS 8; an app that asks for it gets one that works.
    this.#handler(GcClass.Button, "pressedChangedHandler", (self) => input(self).pressedChanged);
    for (const name of ["isPressed", "isTouched"])
      this.#method(GcClass.Button, name, (self) => Number(input(self).pressed));
    host.hostClass(GcClass.Pad, GcClass.Element);
    this.#handler(GcClass.Pad, "valueChangedHandler", (self) => pad(self).changed);
    for (const name of DIRECTIONS)
      this.#method(GcClass.Pad, name, (self) => objects.element(pad(self)[name]));
  }
  #profiles(className: string, snapshotName: string, extended: boolean): void {
    const { host, objects, bytes } = this;
    const of = (self: number): Profile =>
      objects.profiles.get(self) ?? objects.adopt(self, new Profile(extended));
    host.hostClass(className, "NSObject");
    this.#handler(className, "valueChangedHandler", (self) => of(self).changed);
    this.#method(className, "controller", (self) => of(self).controller?.pointer ?? 0);
    for (const name of extended ? EXTENDED_ELEMENTS : GAMEPAD_ELEMENTS)
      this.#method(className, name, (self) => {
        const element = of(self).elements.get(name);
        return element ? objects.element(element) : 0;
      });
    this.#method(className, "saveSnapshot", (self) => {
      const { values, controller } = of(self),
        snapshot = objects.adopt(host.alloc(host.classNamed(snapshotName)), new Profile(extended));
      snapshot.controller = controller;
      snapshot.update(values);
      return host.autorelease(snapshot.pointer);
    });
    this.#method(className, "dealloc", async (self) => {
      await objects.forgetProfile(self);
      host.destroy(self);
    });

    host.hostClass(snapshotName, className);
    const load = (self: number, data: number) => {
      const profile = of(self),
        values = data ? decodeSnapshot(bytes.contents(data), profile.values.length) : undefined;
      return { profile, changes: values ? profile.update(values) : [] };
    };
    this.#method(snapshotName, "initWithSnapshotData:", (self, args) => {
      load(self, args(Argument.First));
      return self;
    });
    this.#method(snapshotName, "initWithController:snapshotData:", (self, args) => {
      load(self, args(Argument.Second)).profile.controller = objects.controllers.get(
        args(Argument.First),
      );
      return self;
    });
    this.#method(snapshotName, "snapshotData", (self) =>
      bytes.data(encodeSnapshot(of(self).values)),
    );
    this.#method(snapshotName, "setSnapshotData:", async (self, args) => {
      const { profile, changes } = load(self, args(Argument.First));
      host.retain(self);
      try {
        await objects.deliver(profile, changes);
      } finally {
        await host.release(self);
      }
    });
  }
}
