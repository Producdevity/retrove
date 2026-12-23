import type { ServiceHost } from "../services/host";
import { installInstanceValues } from "../objc/instance-values";
import { HARDWARE_OUTPUT, HARDWARE_OUTPUT_CHANNELS } from "../../audio/units/session-model";

const Class = {
  Route: "AVAudioSessionRouteDescription",
  Port: "AVAudioSessionPortDescription",
  Channel: "AVAudioSessionChannelDescription",
  Source: "AVAudioSessionDataSourceDescription",
} as const;
const PARAMETER_ERROR = -50;
const ERROR_DOMAIN = "NSOSStatusErrorDomain";
const PORT_UID = "Speaker";
const Label = { Left: 1, Right: 2 } as const;
const CHANNEL_LABELS = [Label.Left, Label.Right] as const;

type RouteHost = Pick<
  ServiceHost,
  | "hostClass"
  | "method"
  | "alloc"
  | "destroy"
  | "retain"
  | "release"
  | "autorelease"
  | "string"
  | "array"
  | "write"
  | "error"
>;

/** The route of a tab: audio goes to the built-in speaker, and nothing comes in. */
export function installAudioRoute(host: RouteHost, constant: (text: string) => number) {
  const pointers = {
    route: host.hostClass(Class.Route, "NSObject"),
    port: host.hostClass(Class.Port, "NSObject"),
    channel: host.hostClass(Class.Channel, "NSObject"),
  };
  const routes = installInstanceValues(host, Class.Route, { objects: ["inputs", "outputs"] });
  const ports = installInstanceValues(host, Class.Port, {
    objects: [
      "portType",
      "portName",
      "UID",
      "channels",
      "dataSources",
      "selectedDataSource",
      "preferredDataSource",
    ],
  });
  const channels = installInstanceValues(host, Class.Channel, {
    objects: ["channelName", "owningPortUID"],
    words: { channelNumber: 0, channelLabel: 0 },
  });
  // No port here has data sources, so there is only the choice of none.
  host.hostClass(Class.Source, "NSObject");
  host.method(Class.Port, false, "setPreferredDataSource:error:", (_self, args) => {
    const [source, error] = [args(0), args(1)];
    if (source && error) host.write(error, host.error(PARAMETER_ERROR, ERROR_DOMAIN));
    return Number(!source);
  });
  const make = async (pointer: number, fill: (self: number) => Promise<void>): Promise<number> => {
    const self = host.autorelease(host.alloc(pointer));
    await fill(self);
    return self;
  };
  const channel = (number: number) =>
    make(pointers.channel, async (self) => {
      await channels.hold(self, "channelName", host.string(`${HARDWARE_OUTPUT} ${number}`));
      await channels.hold(self, "owningPortUID", host.string(PORT_UID));
      channels.set(self, "channelNumber", number);
      channels.set(self, "channelLabel", CHANNEL_LABELS[number - 1] ?? 0);
    });
  const speaker = () =>
    make(pointers.port, async (self) => {
      const output = await Promise.all(
        Array.from({ length: HARDWARE_OUTPUT_CHANNELS }, (_, index) => channel(index + 1)),
      );
      await ports.hold(self, "portType", constant(HARDWARE_OUTPUT));
      await ports.hold(self, "portName", host.string(HARDWARE_OUTPUT));
      await ports.hold(self, "UID", host.string(PORT_UID));
      await ports.hold(self, "channels", host.array(output));
    });
  return {
    route: () =>
      make(pointers.route, async (self) => {
        await routes.hold(self, "inputs", host.array([]));
        await routes.hold(self, "outputs", host.array([await speaker()]));
      }),
  };
}
