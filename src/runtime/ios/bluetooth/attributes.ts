import { emptyGetters } from "../frameworks/helpers";
import { Argument, type HostMethod } from "../objc/host";
import { installInstanceValues, type InstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";
import { BluetoothClass as Class } from "./constants";

const IDENTIFIER = "UUID";

interface MutableAttribute {
  readonly name: string;
  readonly parent: string;
  readonly initializer: string;
  /** Properties in the order the initializer takes them after the type. */
  readonly fields: readonly string[];
  readonly objects: readonly string[];
  readonly words?: Readonly<Record<string, number>>;
}
/** The attributes an app describes itself to publish them. */
const MUTABLE: readonly MutableAttribute[] = [
  {
    name: Class.MutableService,
    parent: Class.Service,
    initializer: "initWithType:primary:",
    fields: ["primary"],
    objects: ["characteristics", "includedServices"],
    words: { primary: 0 },
  },
  {
    name: Class.MutableCharacteristic,
    parent: Class.Characteristic,
    initializer: "initWithType:properties:value:permissions:",
    fields: ["properties", "value", "permissions"],
    objects: ["value", "descriptors"],
    words: { properties: 0, permissions: 0 },
  },
  {
    name: Class.MutableDescriptor,
    parent: Class.Descriptor,
    initializer: "initWithType:value:",
    fields: ["value"],
    objects: ["value"],
  },
];

function initializer(values: InstanceValues, { fields, objects }: MutableAttribute): HostMethod {
  return async (self, args) => {
    await values.hold(self, IDENTIFIER, args(Argument.First));
    for (const [index, field] of fields.entries()) {
      const value = args(Argument.Second + index);
      if (objects.includes(field)) await values.hold(self, field, value);
      else values.set(self, field, value);
    }
    return self;
  };
}

/** Services, characteristics and descriptors, which are plain values until they are published. */
export function installBluetoothAttributes(host: ServiceHost): void {
  for (const name of [Class.Service, Class.Characteristic, Class.Descriptor])
    host.hostClass(name, "NSObject");
  emptyGetters(host, Class.Service, "UUID characteristics includedServices isPrimary peripheral");
  emptyGetters(
    host,
    Class.Characteristic,
    "UUID descriptors isBroadcasted isNotifying properties service value",
  );
  emptyGetters(host, Class.Descriptor, "UUID characteristic value");
  for (const attribute of MUTABLE) {
    const { name, parent, objects, words = {} } = attribute;
    host.hostClass(name, parent);
    const values = installInstanceValues(host, name, {
      objects: [IDENTIFIER, ...objects],
      words,
    });
    host.method(name, false, attribute.initializer, initializer(values, attribute));
    if ("primary" in words)
      host.method(name, false, "isPrimary", (self) => values.get(self, "primary"));
  }
  // Nothing can subscribe without a radio.
  host.method(Class.MutableCharacteristic, false, "subscribedCentrals", () => host.array([]));
}
