import { CdClass, DeleteRule, ErrorCode, Key, ROOT_CLASS } from "../constants";
import { ReportedError } from "../errors";
import { Argument } from "../../objc/host";
import type { CdHost } from "../host";
import { isToMany, type PropertyState } from "../model/state";
import { propertiesOf, relationshipsOf } from "../model/structure";
import type { Objects } from "./objects";
import type { Properties } from "./properties";
import type { ObjectState } from "./state";

const WORD_BYTES = 4;
/** The key Core Data's own error for such a relationship has in its userInfo. */
const DANGLING = "Dangling reference to an invalid object.";
const VALIDATE_VALUE = "validateValue:forKey:error:";
export const Validate = {
  Insert: "validateForInsert:",
  Update: "validateForUpdate:",
  Delete: "validateForDelete:",
} as const;
type Validation = (typeof Validate)[keyof typeof Validate];

const takesAny = (property: PropertyState): boolean =>
  property.kind === "relationship" &&
  isToMany(property) &&
  property.optional &&
  !property.minCount &&
  !property.maxCount;

/** Checks objects against the rules of their model and of their classes. */
export class Validator {
  readonly #host: CdHost;
  readonly #objects: Objects;
  constructor(private readonly properties: Properties) {
    this.#objects = properties.objects;
    this.#host = this.#objects.host;
  }
  install(): void {
    const { states } = this.#objects,
      host = this.#host;
    const answer = async (slot: number, errors: readonly number[]): Promise<number> => {
      if (errors.length) host.report(slot, await this.combined(errors));
      return Number(!errors.length);
    };
    for (const selector of [Validate.Insert, Validate.Update, Validate.Delete])
      host.method(CdClass.Object, false, selector, async (self, args) =>
        answer(args(Argument.First), await this.#own(states.of(self), selector)),
      );
    host.method(CdClass.Object, false, VALIDATE_VALUE, async (self, args) => {
      const [slot, key, error] = [
        args(Argument.First),
        args(Argument.Second),
        args(Argument.Third),
      ];
      const state = states.of(self),
        property = this.#objects.property(state, host.text(key));
      const failure = property && (await this.#failure(state, property, slot && host.read(slot)));
      if (failure) return answer(error, [failure]);
      return host.inherited(ROOT_CLASS, VALIDATE_VALUE, self, [slot, key, error]);
    });
  }
  /** One error for several, as a save reports them. */
  async combined(errors: readonly number[]): Promise<number> {
    const [first = 0, ...more] = errors;
    if (!more.length) return first;
    const host = this.#host;
    return host.error(ErrorCode.MultipleErrors, [[Key.DetailedErrors, host.array(errors)]]);
  }
  /** Validates one object through its class; the errors it reports. */
  async check(state: ObjectState, selector: Validation): Promise<number[]> {
    const host = this.#host;
    if (typeof host.lookup(host.classOf(state.pointer), selector) !== "number")
      return this.#own(state, selector);
    return this.#slot(0, async (slot) => {
      if (await host.truth(state.pointer, selector, [slot])) return [];
      const error = host.read(slot) || (await host.error(ErrorCode.Validation));
      const details = await this.#details(error);
      return details.length ? details : [error];
    });
  }
  async #details(error: number): Promise<number[]> {
    const host = this.#host,
      info = await host.object(error, "userInfo");
    if (!info) return [];
    const list = await host.object(info, "objectForKey:", [host.string(Key.DetailedErrors)]);
    return list ? [...host.items(list)] : [];
  }
  async #slot<Result>(value: number, use: (slot: number) => Promise<Result>): Promise<Result> {
    const { heap } = this.#host.core.guest,
      slot = heap.zero(WORD_BYTES);
    this.#host.write(slot, value);
    try {
      return await use(slot);
    } finally {
      heap.free(slot);
    }
  }
  async #own(state: ObjectState, selector: Validation): Promise<number[]> {
    if (selector === Validate.Delete) return this.#deletion(state);
    const errors: number[] = [];
    for (const property of propertiesOf(state.entity).values()) {
      const error = await this.#property(state, property);
      if (error) errors.push(error);
    }
    return errors;
  }
  /** Checks a property through the class, which may have a method for that key or for all. */
  async #property(state: ObjectState, property: PropertyState): Promise<number> {
    if (property.kind === "fetched" || property.kind === "expression") return 0;
    const host = this.#host,
      { name } = property,
      cls = host.classOf(state.pointer),
      own = `validate${name.slice(0, 1).toUpperCase()}${name.slice(1)}:error:`;
    const custom = [own, VALIDATE_VALUE].some((key) => typeof host.lookup(cls, key) === "number");
    if (!custom && state.row && !state.changed.has(name)) return 0;
    // Members nobody has read need no reading when any number of them will do.
    if (!custom && !state.values.has(name) && takesAny(property)) return 0;
    const value = await this.#objects.value(state, name);
    if (!custom) return this.#failure(state, property, value);
    return this.#slot(value, async (slot) =>
      this.#slot(0, async (error) => {
        const words = [slot, host.string(name), error];
        if (!(await host.truth(state.pointer, VALIDATE_VALUE, words)))
          return host.read(error) || host.error(ErrorCode.Validation);
        const now = host.read(slot);
        if (now !== value) await this.properties.set(state, property, now);
        return 0;
      }),
    );
  }
  /** Whether a relationship leads to an object that is deleted or was never inserted. */
  #dangles(property: PropertyState, value: number): boolean {
    if (property.kind !== "relationship" || !value) return false;
    const members = isToMany(property) ? this.#host.items(value) : [value];
    return members.some((member) => {
      const other = this.#objects.states.find(member);
      return other !== undefined && (other.deleted || !other.context);
    });
  }
  /** The error a value breaks the model's rules with, or 0. */
  async #failure(state: ObjectState, property: PropertyState, value: number): Promise<number> {
    if (state.context && this.#dangles(property, value))
      return this.#error(state, property, value, ErrorCode.Validation, [
        [DANGLING, await this.#host.object(this.#host.classNamed("NSNull"), "null")],
      ]);
    if (property.kind === "relationship" && isToMany(property)) {
      const count = value ? this.#host.items(value).length : 0;
      if (!count && property.optional) return 0;
      if (count < Math.max(property.minCount, Number(!property.optional)))
        return this.#error(state, property, value, ErrorCode.LacksMinimumCount);
      if (property.maxCount && count > property.maxCount)
        return this.#error(state, property, value, ErrorCode.ExceedsMaximumCount);
      return 0;
    }
    if (!value)
      return property.optional
        ? 0
        : this.#error(state, property, value, ErrorCode.MissingMandatory);
    return property.predicates ? this.#predicates(state, property, value) : 0;
  }
  async #predicates(state: ObjectState, property: PropertyState, value: number): Promise<number> {
    const host = this.#host,
      warnings = property.warnings ? host.items(property.warnings) : [];
    for (const [index, predicate] of host.items(property.predicates).entries()) {
      if (await host.truth(predicate, "evaluateWithObject:", [value])) continue;
      const warning = warnings[index] ?? 0,
        code = host.isKind(warning, "NSNumber") ? Number(host.ctx.state.numbers.get(warning)) : 0;
      const extra: [string, number][] = [[Key.ValidationPredicate, predicate]];
      if (warning && !code) extra.push(["NSLocalizedDescription", warning]);
      return this.#error(state, property, value, code || ErrorCode.Validation, extra);
    }
    return 0;
  }
  #error(
    state: ObjectState,
    property: PropertyState,
    value: number,
    code: number,
    extra: readonly [string, number][] = [],
  ): Promise<number> {
    const host = this.#host;
    const info: [string, number][] = [
      [Key.ValidationObject, state.pointer],
      [Key.ValidationKey, host.string(property.name)],
      ...extra,
    ];
    if (value) info.push([Key.ValidationValue, value]);
    return host.error(code, info);
  }
  async #deletion(state: ObjectState): Promise<number[]> {
    const errors: number[] = [];
    for (const relationship of relationshipsOf(state.entity)) {
      if (relationship.deleteRule !== DeleteRule.Deny) continue;
      const value = await this.#objects.value(state, relationship.name);
      if (!value) continue;
      const others = isToMany(relationship) ? this.#host.items(value) : [value];
      if (others.some((other) => !this.#objects.states.of(other).deleted))
        errors.push(await this.#error(state, relationship, value, ErrorCode.DeleteDenied));
    }
    return errors;
  }
  /** Throws what a save has to report. */
  async require(errors: readonly number[]): Promise<void> {
    if (errors.length) throw new ReportedError(await this.combined(errors));
  }
}
