import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";

const CLASS = "MPVolumeView";
/** Images the volume view lets an app replace, each stored per UIControlState. */
const IMAGE_KINDS = [
  ["minimumVolumeSliderImage", "setMinimumVolumeSliderImage:forState:"],
  ["maximumVolumeSliderImage", "setMaximumVolumeSliderImage:forState:"],
  ["volumeThumbImage", "setVolumeThumbImage:forState:"],
  ["routeButtonImage", "setRouteButtonImage:forState:"],
] as const;

/** MPVolumeView: a plain view, since the browser has neither a system volume slider nor AirPlay. */
export function installVolumeView(host: ServiceHost): void {
  host.hostClass(CLASS, "UIView");
  const images = new Map<number, Map<string, number>>();
  const release = async (self: number) => {
    for (const image of images.get(self)?.values() ?? []) await host.release(image);
    images.delete(self);
  };
  installInstanceValues(
    host,
    CLASS,
    {
      objects: ["volumeWarningSliderImage"],
      words: { showsRouteButton: 1, showsVolumeSlider: 1 },
    },
    async (self) => {
      await release(self);
      await host.deallocAs("UIView", self);
    },
  );
  for (const [getter, setter] of IMAGE_KINDS) {
    const key = (state: number) => `${getter}:${state}`;
    host.method(
      CLASS,
      false,
      `${getter}ForState:`,
      (self, args) => images.get(self)?.get(key(args(Argument.First))) ?? 0,
    );
    host.method(CLASS, false, setter, async (self, args) => {
      let stored = images.get(self);
      if (!stored) images.set(self, (stored = new Map<string, number>()));
      const image = args(Argument.First),
        slot = key(args(Argument.Second)),
        old = stored.get(slot);
      if (image) stored.set(slot, host.retain(image));
      else stored.delete(slot);
      if (old) await host.release(old);
    });
  }
  // AirPlay needs a wireless route, and the browser never offers one.
  for (const name of ["areWirelessRoutesAvailable", "isWirelessRouteActive"])
    host.method(CLASS, false, name, () => 0);
}
