import { floatBits, floatFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installPreferenceAccessors, type AccessorHost } from "./preference-accessors";
import {
  restoredPreference,
  storedPreference,
  type PreferenceDictionary,
  type PreferenceValue,
} from "./preference-codec";

const DEFAULTS_CLASS = "NSUserDefaults";
const GLOBAL_DOMAIN = "NSGlobalDomain";
export interface DefaultsStorage {
  read(): unknown;
  write(values: unknown): boolean;
}
interface DefaultsHost extends AccessorHost {
  readonly identifier: string;
  readonly globals: unknown;
  readonly storage: DefaultsStorage;
  singleton(name: string): () => number;
}
function preference(value: unknown): PreferenceValue {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Uint8Array) return value.slice();
  if (value instanceof Date && Number.isFinite(value.getTime())) return new Date(value);
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    return items.map(preference);
  }
  return dictionary(value);
}
function dictionary(value: unknown): PreferenceDictionary {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError("Expected a preferences dictionary.");
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, preference(item)]));
}
export class UserDefaults {
  readonly #application = new Map<string, PreferenceValue>();
  readonly #registration = new Map<string, PreferenceValue>();
  readonly #global: PreferenceDictionary;
  constructor(saved: unknown = {}, globals: unknown = {}) {
    this.#global = dictionary(globals);
    try {
      for (const [key, value] of Object.entries(dictionary(restoredPreference(saved))))
        this.#application.set(key, value);
    } catch {
      this.#application.clear();
    }
  }
  register(values: unknown): void {
    for (const [key, value] of Object.entries(dictionary(values)))
      this.#registration.set(key, value);
  }
  get(key: string): PreferenceValue | undefined {
    return (
      this.#application.get(key) ??
      (Object.hasOwn(this.#global, key) ? this.#global[key] : undefined) ??
      this.#registration.get(key)
    );
  }
  set(key: string, value: unknown): void {
    if (value === undefined || value === null) this.#application.delete(key);
    else this.#application.set(key, preference(value));
  }
  persistent(): PreferenceDictionary {
    return Object.fromEntries(this.#application);
  }
  /** The persistent domain as JSON-safe values for storage. */
  stored(): unknown {
    return storedPreference(this.persistent());
  }
  global(): PreferenceDictionary {
    return this.#global;
  }
  representation(): PreferenceDictionary {
    return { ...Object.fromEntries(this.#registration), ...this.#global, ...this.persistent() };
  }
}
export function installUserDefaults(host: DefaultsHost): void {
  host.hostClass(DEFAULTS_CLASS, "NSObject");
  const defaults = new UserDefaults(host.storage.read(), host.globals);
  const sync = () => Number(host.storage.write(defaults.stored()));
  const access = installPreferenceAccessors(host, DEFAULTS_CLASS, defaults, sync);
  host.method(DEFAULTS_CLASS, true, "standardUserDefaults", host.singleton(DEFAULTS_CLASS));
  host.method(DEFAULTS_CLASS, false, "registerDefaults:", (_, args) =>
    defaults.register(host.plist(args(Argument.First))),
  );
  host.method(
    DEFAULTS_CLASS,
    false,
    "integerForKey:",
    (_, args) => Number(access.value(args(Argument.First))) | 0,
  );
  host.method(DEFAULTS_CLASS, false, "floatForKey:", (_, args) =>
    floatBits(Number(access.value(args(Argument.First))) || 0),
  );
  host.method(DEFAULTS_CLASS, false, "setInteger:forKey:", (_, args) =>
    access.set(args(Argument.Second), args(Argument.First) | 0),
  );
  host.method(DEFAULTS_CLASS, false, "setFloat:forKey:", (_, args) =>
    access.set(args(Argument.Second), floatFromBits(args(Argument.First))),
  );
  host.method(DEFAULTS_CLASS, false, "persistentDomainForName:", (_, args) => {
    const name = host.text(args(Argument.First));
    return name === host.identifier
      ? host.property(defaults.persistent())
      : name === GLOBAL_DOMAIN
        ? host.property(defaults.global())
        : 0;
  });
}
