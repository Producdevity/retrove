import { decodedClass } from "../../foundation/archives/class-names";
import { ArchiveFormatError, ArchiveReference } from "../../foundation/archives/graph";
import type { Operand } from "../../foundation/predicates/nodes";
import type { CdHost } from "../host";
import { ArchiveReader, type ArchivedObject } from "./archive";
import { linkRelationships } from "./copies";
import type { ModelObjects } from "./objects";
import {
  newAttribute,
  newEntity,
  newExpression,
  newFetched,
  newModel,
  newRelationship,
  type EntityState,
  type ModelState,
  type PropertyState,
} from "./state";
import { unusable } from "./unusable";

/** Bits of the `_P` field that property descriptions archive. */
const PropertyFlag = { Transient: 8, Ordered: 1024 } as const;
/** The bit of an attribute's NSFlagsKey for "Allows External Storage". */
const EXTERNAL_STORAGE = 4;

/** Builds a model from the keyed archive a compiled .mom file is. */
export class CompiledModel {
  readonly #reader: ArchiveReader;
  readonly #entities = new Map<number, EntityState>();
  readonly #properties = new Map<number, PropertyState>();
  readonly #model = newModel();
  constructor(
    private readonly objects: ModelObjects,
    bytes: Uint8Array,
  ) {
    this.#reader = new ArchiveReader(bytes);
  }
  private get host(): CdHost {
    return this.objects.host;
  }
  async read(): Promise<ModelState> {
    const { fields } = this.#reader.root(),
      reader = this.#reader,
      model = this.#model;
    for (const [name, field] of reader.dictionary(fields.NSEntities)) {
      const entity = this.#entity(field);
      if (entity) model.entities.set(name, entity);
    }
    for (const entity of model.entities.values()) entity.model = model;
    for (const [index, entity] of this.#entities) await this.#describe(entity, index);
    for (const entity of model.entities.values()) removeInherited(entity);
    linkRelationships(model.entities.values());
    for (const [name, field] of reader.dictionary(fields.NSConfigurations)) {
      const members = [...reader.list(field), ...reader.dictionary(field).values()];
      model.configurations.set(name, [
        ...new Set(members.map((item) => this.#entity(item)).filter((item) => item !== undefined)),
      ]);
    }
    for (const [name, field] of reader.dictionary(fields.NSFetchRequestTemplates))
      model.templates.set(name, this.host.retain(await this.#request(field)));
    if (reader.object(fields.NSVersionIdentifiers))
      model.identifiers = this.host.retain(await this.#foundation(fields.NSVersionIdentifiers));
    return model;
  }
  /** The state for an archived entity, filled in later so references may form cycles. */
  #entity(field: unknown): EntityState | undefined {
    const object = this.#reader.object(field);
    if (!object) return undefined;
    const known = this.#entities.get(object.index);
    if (known) return known;
    const entity = newEntity(
      this.#reader.text(object.fields.NSEntityName) ?? "",
      this.#reader.text(object.fields.NSClassNameForEntity) ?? "NSManagedObject",
    );
    this.#entities.set(object.index, entity);
    return entity;
  }
  async #describe(entity: EntityState, index: number): Promise<void> {
    const reader = this.#reader,
      fields = reader.object(new ArchiveReference(index))?.fields ?? {};
    entity.superentity = this.#entity(fields.NSSuperentity);
    entity.subentities = [...reader.dictionary(fields.NSSubentities).values()]
      .map((field) => this.#entity(field))
      .filter((child) => child !== undefined);
    entity.abstract = reader.flag(fields.NSIsAbstract) || reader.flag(fields.NSAbstract);
    entity.modifier = reader.text(fields.NSVersionHashModifier);
    entity.renaming = reader.text(fields.NSRenamingIdentifier);
    entity.userInfo = await this.#held(fields.NSUserInfo);
    entity.compoundIndexes = await this.#held(fields.NSCompoundIndexes);
    for (const [name, field] of reader.dictionary(fields.NSProperties)) {
      const property = await this.#property(field, name);
      if (property) entity.own.push(property);
      if (property) property.entity ??= entity;
    }
  }
  async #held(field: unknown): Promise<number> {
    const value = this.#reader.value(field);
    return value === undefined ? 0 : this.host.retain(await this.#foundation(field));
  }
  #blank(object: ArchivedObject, name: string): PropertyState {
    switch (object.className) {
      case "NSAttributeDescription":
        return newAttribute(name);
      case "NSRelationshipDescription":
        return newRelationship(name);
      case "NSFetchedPropertyDescription":
        return newFetched(name);
      case "NSExpressionDescription":
        return newExpression(name);
      default:
        throw new Error(`Compiled models with ${object.className} are not implemented`);
    }
  }
  async #property(field: unknown, name: string): Promise<PropertyState | undefined> {
    const object = this.#reader.object(field);
    if (!object) return undefined;
    const known = this.#properties.get(object.index);
    if (known) return known;
    const reader = this.#reader,
      { fields } = object;
    const property = this.#blank(object, name);
    this.#properties.set(object.index, property);
    const flags = reader.number(fields._P) ?? 0;
    property.entity = this.#entity(fields.NSEntity);
    property.optional = reader.flag(fields.NSIsOptional);
    property.transient =
      reader.flag(fields.NSIsTransient) || Boolean(flags & PropertyFlag.Transient);
    property.indexed = reader.flag(fields.NSIsIndexed);
    property.modifier = reader.text(fields.NSVersionHashModifier);
    property.renaming = reader.text(fields.NSRenamingIdentifier);
    property.userInfo = await this.#held(fields.NSUserInfo);
    property.predicates = await this.#validations(fields.NSValidationPredicates);
    property.warnings = await this.#held(fields.NSValidationWarnings);
    await this.#details(property, fields, flags);
    return property;
  }
  async #details(
    property: PropertyState,
    fields: ArchivedObject["fields"],
    flags: number,
  ): Promise<void> {
    const reader = this.#reader;
    switch (property.kind) {
      case "attribute":
        property.type = reader.number(fields.NSAttributeType) ?? 0;
        property.valueClass = reader.text(fields.NSAttributeValueClassName);
        property.transformer = reader.text(fields.NSValueTransformerName);
        property.externalStorage = Boolean(
          (reader.number(fields.NSFlagsKey) ?? 0) & EXTERNAL_STORAGE,
        );
        property.defaultValue = await this.#held(fields.NSDefaultValue);
        break;
      case "relationship": {
        property.destination =
          this.#entity(fields.NSDestinationEntity) ??
          this.#model.entities.get(reader.text(fields._NSDestinationEntityName) ?? "");
        property.minCount = reader.number(fields.NSMinCount) ?? 0;
        property.maxCount = reader.number(fields.NSMaxCount) ?? 0;
        property.deleteRule = reader.number(fields.NSDeleteRule) ?? 0;
        property.ordered =
          reader.flag(fields.NSIsOrdered) ||
          reader.flag(fields.NSOrdered) ||
          Boolean(flags & PropertyFlag.Ordered);
        const name = reader.text(fields._NSInverseRelationshipName) ?? "";
        const inverse = await this.#property(fields.NSInverseRelationship, name);
        if (inverse?.kind === "relationship") property.inverse = inverse;
        break;
      }
      case "fetched":
        property.request = this.host.retain(await this.#request(fields.NSFetchRequest));
        break;
      case "expression":
        property.expression = this.host.retain(await this.#expression(fields.NSExpression));
        property.resultType = reader.number(fields.NSExpressionResultType) ?? 0;
        break;
    }
  }
  async #validations(field: unknown): Promise<number> {
    const listed = this.#reader.list(field);
    if (!listed.length) return 0;
    const predicates: number[] = [];
    for (const item of listed) predicates.push(await this.#predicate(item));
    return this.host.retain(this.host.array(predicates));
  }
  /** One this runtime cannot read fails when it is used, so that the app keeps its model. */
  #predicate(field: unknown): Promise<number> {
    const { predicates } = this.host;
    return this.#readable(
      field,
      (object) => predicates.nodeOf(object) !== undefined,
      (left) => {
        const right = { kind: "literal", value: true } as const;
        return predicates.predicate({ kind: "compare", operator: "==", options: 0, left, right });
      },
    );
  }
  #expression(field: unknown): Promise<number> {
    const { predicates } = this.host;
    return this.#readable(
      field,
      (object) => predicates.hasOperand(object),
      (operand) => predicates.expression(operand),
    );
  }
  async #readable(
    field: unknown,
    complete: (object: number) => boolean,
    failing: (operand: Operand) => number,
  ): Promise<number> {
    try {
      const { names } = this.host.core.registry;
      for (const name of this.#reader.classNames(field))
        if (!names.has(decodedClass(name)))
          throw new ArchiveFormatError(`Compiled models with ${name} are not implemented`);
      const object = await this.#foundation(field);
      if (complete(object)) return object;
      throw new ArchiveFormatError("A compiled model refers to a missing predicate or expression");
    } catch (failure) {
      if (failure instanceof ArchiveFormatError)
        return failing(unusable(this.host, failure.message));
      throw failure;
    }
  }
  async #request(field: unknown): Promise<number> {
    const reader = this.#reader,
      fields = reader.object(field)?.fields;
    if (!fields) throw new Error("A compiled model refers to a missing fetch request");
    const predicate = reader.object(fields.NSPredicate)
      ? await this.#predicate(fields.NSPredicate)
      : 0;
    const name = reader.text(fields.NSEntityName) ?? reader.text(fields.NSEntity);
    return this.objects.request({
      entity: this.#entity(fields.NSEntity) ?? this.#model.entities.get(name ?? ""),
      entityName: name,
      predicate: this.host.retain(predicate),
      limit: reader.number(fields.NSFetchLimit) ?? 0,
      offset: reader.number(fields.NSFetchOffset) ?? 0,
      batchSize: reader.number(fields.NSFetchBatchSize) ?? 0,
      resultType: reader.number(fields.NSResultType) ?? 0,
      sortDescriptors: await this.#descriptors(fields.NSSortDescriptors),
    });
  }
  /** A retained array of sort descriptors, or 0. */
  async #descriptors(field: unknown): Promise<number> {
    const { host } = this,
      reader = this.#reader,
      descriptors: number[] = [];
    for (const item of reader.list(field)) {
      const fields = reader.object(item)?.fields ?? {};
      descriptors.push(
        await host.object(
          host.classNamed("NSSortDescriptor"),
          "sortDescriptorWithKey:ascending:selector:",
          [
            host.string(reader.text(fields.NSKey) ?? ""),
            Number(reader.flag(fields.NSAscending)),
            host.ctx.selector(reader.text(fields.NSSelector) ?? "compare:"),
          ],
        ),
      );
    }
    return descriptors.length ? host.retain(host.array(descriptors)) : 0;
  }
  /** An autoreleased Foundation object for an archived value. */
  async #foundation(field: unknown): Promise<number> {
    const { host } = this,
      value = this.#reader.value(field);
    if (value === undefined || value === null) return 0;
    if (typeof value !== "object") return host.property(value);
    const data = host.data(this.#reader.archiveOf(field));
    return host.object(host.classNamed("NSKeyedUnarchiver"), "unarchiveObjectWithData:", [data]);
  }
}

/** A subentity archives its inherited properties too; only its own stay with it. */
function removeInherited(entity: EntityState): void {
  for (let parent = entity.superentity; parent; parent = parent.superentity) {
    const inherited = new Set(parent.own.map((property) => property.name));
    entity.own = entity.own.filter((property) => !inherited.has(property.name));
  }
}
