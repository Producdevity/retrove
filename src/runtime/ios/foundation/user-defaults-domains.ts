import { Argument } from "../objc/host";
import type { PreferenceAccess } from "./preference-accessors";
import type { PreferenceDictionary } from "./preference-codec";
import { UserDefaults, type DefaultsDomain, type DefaultsHost } from "./user-defaults";
import { installDefaultsUrls } from "./user-defaults-urls";

const DEFAULTS_CLASS = "NSUserDefaults";
const GLOBAL_DOMAIN = "NSGlobalDomain";
const SUITE_INDEX = "/suites";

/** The suites an app has used, remembered so persistentDomainNames can list them. */
export class DomainRegistry {
  readonly #suites = new Map<string, DefaultsDomain>();
  readonly #names: Set<string>;
  constructor(
    private readonly host: DefaultsHost,
    private readonly main: DefaultsDomain,
  ) {
    const saved: unknown = host.suiteStorage(SUITE_INDEX).read();
    const names = Array.isArray(saved) ? saved.filter((n) => typeof n === "string") : [];
    this.#names = new Set(names);
  }
  private remember(): void {
    this.host.suiteStorage(SUITE_INDEX).write([...this.#names]);
  }
  isMain(name: string): boolean {
    return name === this.host.identifier;
  }
  /** The defaults a suite or persistent domain name designates; the app's own name is `main`. */
  domain(name: string): DefaultsDomain {
    if (this.isMain(name)) return this.main;
    let suite = this.#suites.get(name);
    if (!suite) {
      const storage = this.host.suiteStorage(name);
      suite = { defaults: new UserDefaults(storage.read()), storage };
      this.#suites.set(name, suite);
    }
    if (!this.#names.has(name)) {
      this.#names.add(name);
      this.remember();
    }
    return suite;
  }
  names(): string[] {
    return [this.host.identifier, GLOBAL_DOMAIN, ...this.#names];
  }
  has(name: string): boolean {
    return this.isMain(name) || name === GLOBAL_DOMAIN || this.#names.has(name);
  }
  forget(name: string): void {
    if (this.#names.delete(name)) this.remember();
    this.#suites.delete(name);
  }
}

interface DomainBindings {
  readonly registry: DomainRegistry;
  readonly main: DefaultsDomain;
  readonly access: PreferenceAccess;
  readonly domainOf: (self: number) => DefaultsDomain;
  readonly bind: (self: number, domain: DefaultsDomain) => number;
}

export function installDomainMethods(host: DefaultsHost, bindings: DomainBindings): void {
  const { registry, main, domainOf, bind, access } = bindings;
  const { method, text } = host;
  const property = (value: unknown) => host.property(value);
  const persist = ({ defaults, storage }: DefaultsDomain) => storage.write(defaults.stored());
  method(DEFAULTS_CLASS, false, "initWithSuiteName:", (self, args) => {
    const name = args(Argument.First) ? text(args(Argument.First)) : undefined;
    return bind(self, name === undefined ? main : registry.domain(name));
  });
  method(DEFAULTS_CLASS, false, "initWithUser:", (self) => bind(self, main));
  method(DEFAULTS_CLASS, false, "addSuiteNamed:", (self, args) => {
    const name = text(args(Argument.First));
    if (!registry.isMain(name))
      domainOf(self).defaults.addSuite(name, registry.domain(name).defaults);
  });
  method(DEFAULTS_CLASS, false, "removeSuiteNamed:", (self, args) =>
    domainOf(self).defaults.removeSuite(text(args(Argument.First))),
  );
  method(DEFAULTS_CLASS, false, "persistentDomainNames", () => property(registry.names()));
  method(DEFAULTS_CLASS, false, "persistentDomainForName:", (_, args) => {
    const name = text(args(Argument.First));
    if (name === GLOBAL_DOMAIN) return property(main.defaults.global());
    return registry.has(name) ? property(registry.domain(name).defaults.persistent()) : 0;
  });
  method(DEFAULTS_CLASS, false, "setPersistentDomain:forName:", (_, args) => {
    const name = text(args(Argument.Second));
    if (name === GLOBAL_DOMAIN) return;
    const target = registry.domain(name);
    target.defaults.replace(host.plist(args(Argument.First)));
    persist(target);
  });
  method(DEFAULTS_CLASS, false, "removePersistentDomainForName:", (_, args) => {
    const name = text(args(Argument.First));
    if (name === GLOBAL_DOMAIN) return;
    const target = registry.domain(name);
    target.defaults.replace({});
    persist(target);
    if (!registry.isMain(name)) registry.forget(name);
  });
  installVolatileDomains(host, domainOf);
  for (const selector of ["objectIsForcedForKey:", "objectIsForcedForKey:inDomain:"])
    method(DEFAULTS_CLASS, false, selector, () => 0);
  installDefaultsUrls(host, access);
}

function installVolatileDomains(
  host: DefaultsHost,
  domainOf: (self: number) => DefaultsDomain,
): void {
  const { method, text } = host;
  method(DEFAULTS_CLASS, false, "setVolatileDomain:forName:", (self, args) =>
    domainOf(self).defaults.setVolatile(
      text(args(Argument.Second)),
      host.plist(args(Argument.First)),
    ),
  );
  method(DEFAULTS_CLASS, false, "volatileDomainForName:", (self, args) => {
    const values: PreferenceDictionary | undefined = domainOf(self).defaults.volatile(
      text(args(Argument.First)),
    );
    return values ? host.property(values) : 0;
  });
  method(DEFAULTS_CLASS, false, "removeVolatileDomainForName:", (self, args) =>
    domainOf(self).defaults.removeVolatile(text(args(Argument.First))),
  );
  method(DEFAULTS_CLASS, false, "volatileDomainNames", (self) =>
    host.property(domainOf(self).defaults.volatileNames()),
  );
}
