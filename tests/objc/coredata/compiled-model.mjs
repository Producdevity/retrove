import {ArchiveReference} from '../../../src/runtime/ios/foundation/archives/graph.ts';
import {encodeBinaryPlist} from '../../../src/runtime/ios/foundation/archives/plist-writer.ts';

const PARENTS = {NSMutableDictionary: ['NSDictionary'], NSMutableSet: ['NSSet'], NSMutableArray: ['NSArray'], NSAttributeDescription: ['NSPropertyDescription'], NSRelationshipDescription: ['NSPropertyDescription'], NSFetchRequest: ['NSPersistentStoreRequest'], NSComparisonPredicate: ['NSPredicate'], NSCompoundPredicate: ['NSPredicate'], NSFetchedPropertyDescription: ['NSPropertyDescription'], NSDecimalNumberPlaceholder: ['NSDecimalNumber', 'NSNumber', 'NSValue'], NSSymbolicExpression: ['NSExpression'], NSFunctionExpression: ['NSExpression'], NSKeyPathExpression: ['NSFunctionExpression', 'NSExpression']};
/** The `_P` bits momc writes for a property: 179 when optional, 129 when required. */
const bits = ({required, transient, ordered}) => (required ? 129 : 179) | (transient ? 8 : 0) | (ordered ? 1024 : 0);
const keyed = options => ({_P: bits(options), ...(!options.required && {NSIsOptional: true}), ...(options.transient && {NSIsTransient: true})});

/** Writes the keyed archive a compiled .mom file is, with the keys files made by Apple's momc hold. */
export function compileModel(spec, {templates = {}, configurations = {}, identifiers = ['']} = {}) {
  const objects = ['$null'], classes = new Map();
  const add = value => { objects.push(value); return new ArchiveReference(objects.length - 1); };
  const cls = name => { if (!classes.has(name)) classes.set(name, add({$classes: [name, ...(PARENTS[name] ?? []), 'NSObject'], $classname: name})); return classes.get(name); };
  const strings = new Map(), text = value => { if (value === undefined) return new ArchiveReference(0); if (!strings.has(value)) strings.set(value, add(value)); return strings.get(value); };
  const object = (name, fields) => add({$class: cls(name), ...fields});
  const dictionary = entries => object('NSMutableDictionary', {'NS.keys': Object.keys(entries).map(text), 'NS.objects': Object.values(entries)});
  const entities = {}, properties = {}, model = add({});
  for (const name of Object.keys(spec)) entities[name] = add({});
  const names = Object.keys(spec);
  const inherited = name => ({...(spec[name].parent ? inherited(spec[name].parent) : {}), ...(properties[name] ?? {})});
  for (const name of names) {
    const {attributes = {}, relationships = {}, fetched = {}} = spec[name];
    properties[name] = {};
    for (const key of [attributes, relationships, fetched].flatMap(Object.keys)) properties[name][key] = add({});
  }
  for (const name of names) {
    const {attributes = {}, relationships = {}, fetched = {}} = spec[name];
    for (const [key, value] of Object.entries(attributes)) {
      const options = typeof value === 'number' ? {type: value} : value;
      objects[properties[name][key].index] = {$class: cls('NSAttributeDescription'), NSPropertyName: text(key), NSEntity: entities[name], NSAttributeType: options.type, NSRenamingIdentifier: text(options.renaming ?? key), ...keyed(options), NSFlagsKey: options.external ? 4 : 0, ...(options.default !== undefined && {NSDefaultValue: typeof options.default === 'function' ? options.default({object}) : add(options.default)}), ...(options.transformer && {NSValueTransformerName: text(options.transformer)}), ...(options.validate && {NSValidationPredicates: object('NSArray', {'NS.objects': options.validate.map(build => build({object, text, add, dictionary}))}), NSValidationWarnings: object('NSArray', {'NS.objects': options.validate.map(() => add(1550))})})};
    }
    for (const [key, options] of Object.entries(relationships))
      objects[properties[name][key].index] = {$class: cls('NSRelationshipDescription'), NSPropertyName: text(key), NSEntity: entities[name], NSRenamingIdentifier: text(options.renaming ?? key), NSDestinationEntity: entities[options.to], _NSDestinationEntityName: text(options.to), NSInverseRelationship: options.inverse ? properties[options.to][options.inverse] : new ArchiveReference(0), _NSInverseRelationshipName: text(options.inverse), NSDeleteRule: options.rule ?? 1, NSMinCount: options.min ?? 0, NSMaxCount: options.many ? options.max ?? 0 : 1, ...keyed(options), ...(options.ordered && {NSIsOrdered: true})};
    for (const [key, build] of Object.entries(fetched))
      objects[properties[name][key].index] = {$class: cls('NSFetchedPropertyDescription'), NSPropertyName: text(key), NSEntity: entities[name], NSRenamingIdentifier: text(key), NSFetchRequest: build({object, text, add, dictionary, entities}), NSIsOptional: true, NSIsTransient: true, _P: 191};
    const children = names.filter(child => spec[child].parent === name);
    objects[entities[name].index] = {$class: cls('NSEntityDescription'), NSEntityName: text(name), NSClassNameForEntity: text(spec[name].class ?? 'NSManagedObject'), NSManagedObjectModel: model, NSProperties: dictionary(inherited(name)), NSSubentities: dictionary(Object.fromEntries(children.map(child => [child, entities[child]]))), NSSuperentity: spec[name].parent ? entities[spec[name].parent] : new ArchiveReference(0), NSUserInfo: dictionary({}), NSVersionHashModifier: new ArchiveReference(0), NSRenamingIdentifier: text(spec[name].renaming ?? name), ...(spec[name].abstract && {NSIsAbstract: true})};
  }
  const requests = Object.fromEntries(Object.entries(templates).map(([name, build]) => [name, build({object, text, add, dictionary, entities})]));
  objects[model.index] = {$class: cls('NSManagedObjectModel'), NSEntities: dictionary(entities), NSFetchRequestTemplates: Object.keys(requests).length ? dictionary(requests) : new ArchiveReference(0), NSVersionIdentifiers: object('NSSet', {'NS.objects': identifiers.map(text)}), ...(Object.keys(configurations).length && {NSConfigurations: dictionary(Object.fromEntries(Object.entries(configurations).map(([name, list]) => [name, object('NSArray', {'NS.objects': list.map(entity => entities[entity])})])))})};
  return encodeBinaryPlist({$version: 100000, $archiver: 'NSKeyedArchiver', $top: {root: model}, $objects: objects});
}
/** The files of a .momd folder; `versions` maps a version name to [bytes, {entity: hash}]. */
export function modelFolder(path, versions, current) {
  const files = new Map(Object.entries(versions).map(([name, [bytes]]) => [`${path}/${name}.mom`, bytes]));
  files.set(`${path}/VersionInfo.plist`, encodeBinaryPlist({NSManagedObjectModel_VersionHashes: Object.fromEntries(Object.entries(versions).map(([name, [, hashes]]) => [name, hashes])), ...(current && {NSManagedObjectModel_CurrentVersionName: current})}));
  return files;
}
/** A decimal default as momc writes it, with the mantissa in little-endian shorts. */
export const decimalDefault = (mantissa, exponent, negative = false) => ({object}) => {
  const bytes = new Uint8Array(16), view = new DataView(bytes.buffer);
  let length = 0;
  for (let rest = BigInt(mantissa); rest; rest >>= 16n) view.setUint16(2 * length++, Number(rest & 0xffffn), true);
  return object('NSDecimalNumberPlaceholder', {'NS.mantissa': bytes, 'NS.mantissa.bo': 1, 'NS.length': length, 'NS.exponent': exponent, 'NS.negative': negative, 'NS.compact': true});
};
const self = ({object}) => object('NSSelfExpression', {NSExpressionType: 1});
const list = ({object}, members) => object('NSArray', {'NS.objects': members});
export const keyPath = path => b => b.object('NSKeyPathExpression', {NSExpressionType: 3, NSOperand: self(b), NSSelectorName: b.text('valueForKeyPath:'), NSArguments: list(b, [b.object('NSKeyPathSpecifierExpression', {NSExpressionType: 10, NSKeyPath: b.text(path)})])});
/** `path[SIZE]` and its like; momc archives the word as a symbol. */
export const elementOf = (path, word) => b => b.object('NSFunctionExpression', {NSExpressionType: 4, NSOperand: b.object('NSConstantValueExpression', {NSExpressionType: 0, NSConstantValueClassName: b.text('_NSPredicateUtilities')}), NSSelectorName: b.text('objectFrom:withIndex:'), NSArguments: list(b, [keyPath(path)(b), b.object('NSSymbolicExpression', {NSExpressionType: 11, NSToken: b.text(word)})])});
/** An expression no runtime knows. */
export const strange = b => b.object('NSStrangeExpression', {NSExpressionType: 99});
/** `path operator constant` as the archived comparison predicate momc writes; `path` may be an expression. */
export const comparison = (path, operator, value) => b => {
  const {object, text, add} = b;
  const right = typeof value === 'object' ? object('NSVariableExpression', {NSExpressionType: 2, NSVariable: text(value.variable)}) : object('NSConstantValueExpression', {NSExpressionType: 0, NSConstantValue: add(value)});
  return object('NSComparisonPredicate', {NSPredicateOperator: object('NSComparisonPredicateOperator', {NSOperatorType: operator, NSModifier: 0}), NSLeftExpression: (typeof path === 'function' ? path : keyPath(path))(b), NSRightExpression: right});
};
/** An archived fetch request for `entity`. */
export const request = (entity, predicate) => b => b.object('NSFetchRequest', {NSEntity: b.entities[entity], NSPredicate: predicate(b)});
