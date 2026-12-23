import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { MapClass, Tracking } from "./constants";
import { forgetDestroyed, type MapHost } from "./host";
import type { Maps, MapState } from "./map-state";
import type { Coordinate } from "./projection";
import { coordinateAt, coordinateDoubles, doublesMethod } from "./values";

const { UserLocation: USER } = MapClass;
const LISTENER = "_MKMapLocationListener";
const MANAGER = "CLLocationManager";
/** kCLLocationCoordinate2DInvalid, for a user nobody has located. */
const UNKNOWN: Coordinate = { latitude: -180, longitude: -180 };
const TITLE = "Current Location";

/** The user's location on a map. Core Location always refuses it here, so no dot appears. */
export class UserLocations {
  readonly #listeners = new Map<number, MapState>();
  readonly #coordinates = new Map<number, Coordinate>();
  constructor(
    private readonly host: MapHost,
    private readonly maps: Maps,
  ) {
    host.hostClass(USER, "NSObject");
    const values = installInstanceValues(host, USER, { objects: ["title", "subtitle"] });
    host.method(USER, false, "title", (self) => values.get(self, "title") || host.string(TITLE));
    for (const name of ["location", "heading"]) host.method(USER, false, name, () => 0);
    host.method(USER, false, "isUpdating", (self) =>
      Number(maps.all().some(({ user, showsUser }) => user === self && showsUser)),
    );
    forgetDestroyed(host, this.#coordinates);
    doublesMethod(host, USER, "coordinate", (self) =>
      coordinateDoubles(this.#coordinates.get(self) ?? UNKNOWN),
    );
    host.method(USER, false, "setCoordinate:", (self, args) => {
      this.#coordinates.set(self, coordinateAt(args));
    });
    host.hostClass(LISTENER, "NSObject");
    host.method(LISTENER, false, "locationManager:didFailWithError:", async (self, args) => {
      const state = this.#listeners.get(self);
      if (!state?.showsUser) return;
      await maps.tell(state, "mapView:didFailToLocateUserWithError:", [args(Argument.Second)]);
      if (state.tracking !== Tracking.None) await this.track(state, Tracking.None, true);
    });
  }

  async object(state: MapState): Promise<number> {
    state.user ||= await this.host.make(USER);
    return state.user;
  }
  async show(state: MapState, shows: boolean): Promise<void> {
    if (state.showsUser === shows) return;
    const { host, maps } = this;
    state.showsUser = shows;
    if (!shows) {
      if (state.tracking !== Tracking.None) await this.track(state, Tracking.None, true);
      await host.send(state.manager, "stopUpdatingLocation");
      await maps.tell(state, "mapViewDidStopLocatingUser:");
      return;
    }
    await maps.tell(state, "mapViewWillStartLocatingUser:");
    if (!state.manager) {
      state.manager = await host.make(MANAGER);
      state.listener = await host.make(LISTENER);
      this.#listeners.set(state.listener, state);
      await host.send(state.manager, "setDelegate:", [state.listener]);
    }
    await host.send(state.manager, "startUpdatingLocation");
  }
  async track(state: MapState, mode: number, animated: boolean): Promise<void> {
    if (state.tracking === mode) return;
    state.tracking = mode;
    await this.maps.tell(state, "mapView:didChangeUserTrackingMode:animated:", [
      mode,
      Number(animated),
    ]);
    if (mode !== Tracking.None) await this.show(state, true);
  }
  async close(state: MapState): Promise<void> {
    const { host } = this;
    if (state.manager) {
      await host.send(state.manager, "setDelegate:", [0]);
      await host.release(state.manager);
      this.#listeners.delete(state.listener);
      await host.release(state.listener);
    }
    if (state.user) await host.release(state.user);
  }
}
