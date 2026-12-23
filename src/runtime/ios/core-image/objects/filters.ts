import { Argument, type GuestArguments, type HostResult } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { FILTERS, type FilterDefinition } from "../filters/table";
import { CATEGORY_PREFIX, filterAttributes } from "./attributes";
import { boxed, filterInputs, inputValues, type InputValues } from "./filter-values";
import { CiClass, type CoreImage } from "./host";

const OUTPUT = "outputImage";
const OBJECT = "NSObject";
const PAIR = 2;

/** A filter an app made by name; its inputs hold references. */
interface FilterState {
  readonly definition: FilterDefinition;
  readonly values: Map<string, number>;
}

/** What decides the output of a filter. */
export interface FilterSetting {
  readonly definition: FilterDefinition;
  readonly values: InputValues;
}

/** CIFilter instances. An app's own subclass has no state here and works by its own properties. */
export class Filters {
  readonly states = new Map<number, FilterState>();
  readonly names = new Map<number, string>();
  constructor(readonly ci: CoreImage) {}

  /** An autoreleased filter with its defaults set, or nil for a name that is not there. */
  async make(name: string): Promise<number> {
    const definition = FILTERS.get(name),
      { host } = this.ci;
    if (!definition) return 0;
    const self = host.alloc(host.classNamed(CiClass.Filter));
    this.states.set(self, { definition, values: new Map() });
    await this.setDefaults(self);
    return host.autorelease(self);
  }
  async setDefaults(self: number): Promise<void> {
    const state = this.states.get(self);
    for (const [key, entry] of Object.entries(state?.definition.inputs ?? {})) {
      const value = await boxed(this.ci, entry, entry.default);
      if (state && value) await this.set(state, key, value);
    }
  }
  async set({ values }: FilterState, key: string, value: number): Promise<void> {
    const { host } = this.ci,
      old = values.get(key);
    if (value) values.set(key, host.retain(value));
    else values.delete(key);
    if (old) await host.release(old);
  }
  async output(self: number): Promise<number> {
    const state = this.states.get(self);
    if (!state) return 0;
    const values = await inputValues(this.ci, state.definition, state.values),
      picture = state.definition.output(filterInputs(values));
    return picture ? this.ci.image(picture) : 0;
  }
  /** What a filter is set to now; undefined when an app's own code computes the output. */
  async setting(self: number): Promise<FilterSetting | undefined> {
    const state = this.states.get(self);
    if (!state || this.ci.host.overrides(self, OUTPUT)) return undefined;
    const { definition, values } = state;
    return { definition, values: await inputValues(this.ci, definition, values) };
  }
  async copy(self: number): Promise<number> {
    const { host } = this.ci,
      state = this.states.get(self),
      copy = host.alloc(host.read(self));
    if (state) {
      const values = new Map([...state.values].map(([key, value]) => [key, host.retain(value)]));
      this.states.set(copy, { ...state, values });
    }
    const name = this.names.get(self);
    if (name !== undefined) this.names.set(copy, name);
    return copy;
  }
  async forget(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    this.names.delete(self);
    for (const value of state?.values.values() ?? []) await this.ci.host.release(value);
  }
}

function installFactories(filters: Filters): void {
  const { host } = filters.ci,
    name = CiClass.Filter;
  host.method(name, true, "filterWithName:", (_cls, args) =>
    filters.make(host.text(args(Argument.First))),
  );
  host.method(name, true, "filterWithName:keysAndValues:", async (_cls, args) => {
    const self = await filters.make(host.text(args(Argument.First)));
    if (!self) return 0;
    for (let index: number = Argument.Second; args(index); index += PAIR)
      await host.send(self, "setValue:forKey:", [args(index + 1), args(index)]);
    return self;
  });
  const named = (categories: readonly string[]) =>
    host.array(
      [...FILTERS.values()]
        .filter((filter) =>
          categories.every((category) =>
            filter.categories.some((own) => category === `${CATEGORY_PREFIX}${own}`),
          ),
        )
        .map((filter) => host.string(filter.name)),
    );
  host.method(name, true, "filterNamesInCategory:", (_cls, args) =>
    named(args(Argument.First) ? [host.text(args(Argument.First))] : []),
  );
  host.method(name, true, "filterNamesInCategories:", (_cls, args) =>
    named(host.items(args(Argument.First)).map((category) => host.text(category))),
  );
}
/** Key-value coding, which is how iOS 7 sets and reads the inputs. */
function installInputs(filters: Filters): void {
  const { host } = filters.ci,
    { registry } = host.core,
    name = CiClass.Filter;
  const inherited = (self: number, selector: string, args: GuestArguments) =>
    callImplementation(registry.lookup(host.classNamed(OBJECT), selector), self, args);
  const input = (self: number, key: string) => {
    const state = filters.states.get(self);
    return state && Object.hasOwn(state.definition.inputs, key) ? state : undefined;
  };
  host.method(name, false, "setValue:forKey:", async (self, args): Promise<HostResult> => {
    const key = host.text(args(Argument.Second)),
      state = input(self, key);
    if (!state) return inherited(self, "setValue:forKey:", args);
    await filters.set(state, key, args(Argument.First));
    return undefined;
  });
  host.method(name, false, "valueForKey:", (self, args) => {
    const key = host.text(args(Argument.First)),
      state = input(self, key);
    return state ? (state.values.get(key) ?? 0) : inherited(self, "valueForKey:", args);
  });
}

export function installFilters(ci: CoreImage): Filters {
  const { host } = ci,
    name = CiClass.Filter,
    filters = new Filters(ci);
  host.hostClass(name, OBJECT);
  installFactories(filters);
  installInputs(filters);
  host.method(name, false, "setDefaults", (self) => filters.setDefaults(self));
  host.method(name, false, OUTPUT, (self) => filters.output(self));
  host.method(name, false, "name", (self) => {
    const text = filters.names.get(self) ?? filters.states.get(self)?.definition.name;
    return text === undefined ? 0 : host.string(text);
  });
  host.method(name, false, "setName:", (self, args) => {
    filters.names.set(self, host.text(args(Argument.First)));
  });
  const definition = (self: number) => filters.states.get(self)?.definition;
  host.method(name, false, "inputKeys", (self) =>
    host.array(Object.keys(definition(self)?.inputs ?? {}).map((key) => host.string(key))),
  );
  host.method(name, false, "outputKeys", (self) =>
    host.array(definition(self) ? [host.string(OUTPUT)] : []),
  );
  host.method(name, false, "attributes", (self) => {
    const own = definition(self);
    return own
      ? filterAttributes(ci, own)
      : host.object(host.classNamed("NSDictionary"), "dictionary");
  });
  for (const selector of ["copy", "copyWithZone:"])
    host.method(name, false, selector, (self) => filters.copy(self));
  host.method(name, false, "dealloc", async (self) => {
    await filters.forget(self);
    await host.deallocAs(OBJECT, self);
  });
  return filters;
}
