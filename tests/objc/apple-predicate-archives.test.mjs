import { test } from 'vite-plus/test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
import { guestValues } from './guest-values.mjs';
import { archiveOf, archives, described, uid } from './apple-archive.mjs';

const EXPRESSION = ['NSExpression', 'NSObject'], PREDICATE = ['NSPredicate', 'NSObject'], OPERATOR = ['NSPredicateOperator', 'NSObject'];
const constant = value => ({ $class: ['NSConstantValueExpression', ...EXPRESSION], NSExpressionType: 0, NSConstantValue: value });
const SELF = { $class: ['NSSelfExpression', ...EXPRESSION], NSExpressionType: 1 };
const array = (...items) => ({ $class: ['NSArray', 'NSObject'], 'NS.objects': items });
const specifier = path => ({ $class: ['NSKeyPathSpecifierExpression', ...EXPRESSION], NSExpressionType: 10, NSKeyPath: path });
const keyPath = (path, selector = 'valueForKey:', operand = SELF) => ({
  $class: ['NSKeyPathExpression', 'NSFunctionExpression', ...EXPRESSION], NSExpressionType: 3,
  NSOperand: operand, NSSelectorName: selector, NSArguments: array(specifier(path)),
});
const comparisonOperator = (type, options = 0, modifier = 0) => ({
  $class: ['NSComparisonPredicateOperator', ...OPERATOR], NSOperatorType: type, NSModifier: modifier, NSOptions: options, NSVariant: type,
});
const substringOperator = (type, position, flags = 0) => ({
  $class: ['NSSubstringPredicateOperator', 'NSStringPredicateOperator', ...OPERATOR], NSOperatorType: type, NSPosition: position, NSFlags: flags, NSModifier: 0,
});
const comparison = (left, right, operator) => ({
  $class: ['NSComparisonPredicate', ...PREDICATE], NSLeftExpression: left, NSRightExpression: right, NSPredicateOperator: operator,
});
const compound = (type, ...children) => ({ $class: ['NSCompoundPredicate', ...PREDICATE], NSCompoundPredicateType: type, NSSubpredicates: array(...children) });
const SCORE = comparison(keyPath('score'), constant(5), comparisonOperator(2));
const NAME = comparison(keyPath('name'), constant('A'), substringOperator(8, 0));

/** Lays nested descriptions out as the entries of an archive; scalars and classes are entries too. */
function laidOut(root) {
  const entries = [], classes = new Map();
  const add = value => {
    const index = entries.push(value);
    if (value === null) { entries.pop(); return uid(0); }
    if (typeof value !== 'object') return uid(index);
    const { $class, ...fields } = value, body = {};
    entries[index - 1] = body;
    if (!classes.has($class[0])) classes.set($class[0], entries.push(described(...$class)));
    body.$class = uid(classes.get($class[0]));
    for (const [key, field] of Object.entries(fields))
      body[key] = Array.isArray(field) ? field.map(add) : field !== null && typeof field !== 'object' && !/Value$|Name$|KeyPath$|Variable$/.test(key) ? field : add(field);
    return uid(index);
  };
  add(root);
  return archiveOf(...entries);
}
async function session(t, options) {
  const x = await fixture(t, () => {}, new Map(), options), v = guestValues(x), a = archives(x);
  const load = description => a.read(laidOut(description));
  const format = async object => v.text(await x.send(object, 'predicateFormat'));
  const parse = async (text, ...values) => x.send(x.cls('NSPredicate'), 'predicateWithFormat:argumentArray:', await v.str(text), await v.array(values));
  const expression = async text => x.send(x.cls('NSExpression'), 'expressionWithFormat:argumentArray:', await v.str(text), await v.array([]));
  const matches = async (predicate, score, name) => {
    const object = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    await x.send(object, 'setObject:forKey:', await v.number(score), await v.str('score'));
    await x.send(object, 'setObject:forKey:', await v.str(name), await v.str('name'));
    return x.send(predicate, 'evaluateWithObject:', object);
  };
  return { x, v, ...a, load, format, parse, expression, matches };
}

test('a compound predicate is read from its parts', async t => {
  const s = await session(t);
  const predicate = await s.load(compound(1, SCORE, NAME));
  assert.equal(await s.format(predicate), 'score > 5 AND name BEGINSWITH "A"');
  assert.equal(await s.matches(predicate, 6, 'Ann'), 1);
  assert.equal(await s.matches(predicate, 5, 'Ann'), 0);
  assert.equal(await s.matches(predicate, 6, 'Bob'), 0);
  assert.equal(await s.x.send(predicate, 'compoundPredicateType'), 1);
  assert.equal(await s.x.send(predicate, 'isEqual:', await s.parse('score > 5 AND name BEGINSWITH "A"')), 1);
  assert.equal(await s.format(await s.load(compound(0, SCORE))), 'NOT score > 5');
  assert.equal(await s.format(await s.load(compound(2, SCORE, NAME))), 'score > 5 OR name BEGINSWITH "A"');
});
test('a compound predicate is written as its parts', async t => {
  const s = await session(t);
  assert.deepEqual(await s.tree(await s.parse('score > 5 AND name BEGINSWITH "A"')), compound(1, SCORE, NAME));
  assert.deepEqual(await s.tree(await s.parse('NOT score > 5')), compound(0, SCORE));
  assert.deepEqual(await s.tree(await s.parse('SELF ENDSWITH[cd] "x"')), comparison(SELF, constant('x'), substringOperator(9, 1, 3)));
  assert.deepEqual(await s.tree(await s.parse('ALL a.b <= 5')), comparison(keyPath('a.b', 'valueForKeyPath:'), constant(5), comparisonOperator(1, 0, 1)));
});
test('every operator, constant and expression comes back from its archive', async t => {
  const s = await session(t);
  for (const text of [
    'a < 1', 'a >= 1', 'a == 1', 'a !=[c] "b"', 'a MATCHES "x.*"', 'a LIKE[cd] "x*"', 'a CONTAINS[c] "x"', 'a IN {1, 2}', 'a BETWEEN {1, 2}',
    'ANY a.b == nil', 'TRUEPREDICATE', 'FALSEPREDICATE', 'a == $limit', 'sum(a) > 2', 'a + 1 == 3', 'SUBQUERY(a, $x, $x.b > 1) == 2', 'a UNION b == c', 'NOT (a == 1 OR b == 2)',
  ]) {
    const predicate = await s.parse(text), expected = await s.format(predicate);
    assert.equal(await s.format(await s.read(await bytesOf(s, predicate))), expected, text);
  }
  assert.deepEqual(await s.tree(await s.parse('TRUEPREDICATE')), { $class: ['NSTruePredicate', ...PREDICATE] });
  const limit = await s.tree(await s.expression('$limit'));
  assert.deepEqual(limit, { $class: ['NSVariableExpression', ...EXPRESSION], NSExpressionType: 2, NSVariable: 'limit' });
  const equality = (await s.tree(await s.parse('a != 1'))).NSPredicateOperator;
  assert.deepEqual(equality, { $class: ['NSEqualityPredicateOperator', ...OPERATOR], NSOperatorType: 5, NSModifier: 0, NSNegate: true, NSOptions: 0 });
});
async function bytesOf(s, object) {
  const data = await s.x.send(s.x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', object);
  return s.x.cpu.read(await s.x.send(data, 'bytes'), await s.x.send(data, 'length')).slice();
}
test('a predicate that cannot be archived raises', async t => {
  const s = await session(t);
  for (const [make, message] of [
    [() => s.parse('a[SIZE] == 1'), /index SIZE of an NSExpression cannot be archived/],
    [() => s.x.send(s.x.cls('NSPredicate'), 'predicateWithBlock:', 0), /NSInvalidArchiveOperationException.*An NSPredicate with a block cannot be archived/],
  ]) await assert.rejects(async () => s.written(await make()), message);
});
test('damaged predicates are refused', async t => {
  const s = await session(t), refuse = (description, message) => assert.rejects(s.load(description), message);
  const without = (description, key) => Object.fromEntries(Object.entries(description).filter(([name]) => name !== key));
  for (const key of ['NSLeftExpression', 'NSRightExpression', 'NSPredicateOperator'])
    await refuse(without(SCORE, key), new RegExp(`no value for key '${key}'`));
  await refuse({ ...SCORE, NSLeftExpression: array() }, /'NSLeftExpression' is not an NSExpression/);
  await refuse({ ...SCORE, NSPredicateOperator: SELF }, /'NSPredicateOperator' is not an NSPredicateOperator/);
  await refuse(comparison(SELF, SELF, comparisonOperator(42)), /unknown operator 42/);
  await refuse(comparison(SELF, SELF, comparisonOperator(2, 0, 9)), /unknown modifier 9/);
  await refuse(comparison(SELF, SELF, without(comparisonOperator(2), 'NSOperatorType')), /no value for key 'NSOperatorType'/);
  await refuse(without(compound(1, SCORE), 'NSSubpredicates'), /no value for key 'NSSubpredicates'/);
  await refuse(without(compound(1, SCORE), 'NSCompoundPredicateType'), /no value for key 'NSCompoundPredicateType'/);
  await refuse(compound(7, SCORE), /type 7 and 1 subpredicates/);
  await refuse(compound(0, SCORE, NAME), /type 0 and 2 subpredicates/);
  await refuse(compound(1, SELF), /'NSSubpredicates' is not an NSPredicate/);
  await refuse({ $class: PREDICATE }, /NSPredicate has no contents/);
  await refuse({ $class: EXPRESSION }, /NSExpression has no contents/);
  await refuse(comparison(keyPath('a', 'dealloc'), SELF, comparisonOperator(2)), /unknown form \(dealloc\)/);
  await refuse({ ...keyPath('a'), NSArguments: array() }, /unknown form/);
  await refuse(without(specifier('a'), 'NSKeyPath'), /no value for key 'NSKeyPath'/);
  await refuse(without(constant(1), 'NSConstantValue'), /no value for key 'NSConstantValueClassName'/);
  await refuse({ $class: ['NSTernaryExpression', ...EXPRESSION] }, /cannot decode object of class \(NSTernaryExpression\)/);
});
test('a predicate and an expression that contain themselves are refused', async t => {
  const s = await session(t);
  await assert.rejects(s.read(archiveOf(
    { $class: uid(3), NSCompoundPredicateType: 1, NSSubpredicates: uid(2) }, { $class: uid(4), 'NS.objects': [uid(1)] },
    described('NSCompoundPredicate', ...PREDICATE), described('NSArray', 'NSObject'),
  )), /not a complete predicate/);
  await assert.rejects(s.read(archiveOf(
    { $class: uid(3), NSExpressionType: 14, NSCollection: uid(2) }, { $class: uid(4), 'NS.objects': [uid(1)] },
    described('NSAggregateExpression', ...EXPRESSION), described('NSArray', 'NSObject'),
  )), /not a complete expression/);
});
