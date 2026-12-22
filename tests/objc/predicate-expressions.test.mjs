import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {doubleFromBigInt, doubleWords} from '../../src/runtime/ios/abi/scalars.ts';

const BLOCK = 0x9000;
/** Formats, evaluates and describes predicates; `body` runs behind every guest block. */
const setup = async (t, body = () => 0) => {
  const x = await fixture(t, (address, args) => address === BLOCK ? body(args, x) : undefined), v = guestValues(x);
  const block = x.heap.zero(20);
  x.objc.setDispatch({copy: async at => at, release: async () => {}});
  x.write(block, x.cls('NSGlobalBlock'));
  x.write(block + 4, 1 << 28);
  x.write(block + 12, BLOCK);
  const map = async pairs => {
    const result = await x.send(x.cls('NSMutableDictionary'), 'dictionary');
    for (const [key, value] of Object.entries(pairs)) await x.send(result, 'setObject:forKey:', value, await v.str(key));
    return result;
  };
  const predicate = async (format, ...args) => x.send(x.cls('NSPredicate'), 'predicateWithFormat:', await v.str(format), ...args);
  const expression = async (format, ...args) => x.send(x.cls('NSExpression'), 'expressionWithFormat:', await v.str(format), ...args);
  const evaluate = (self, object = 0, context = 0) => x.send(self, 'expressionValueWithObject:context:', object, context);
  const real = async number => doubleFromBigInt(await x.send(number, 'doubleValue'));
  const format = async self => v.text(await x.send(self, 'predicateFormat'));
  const constant = value => x.send(x.cls('NSExpression'), 'expressionForConstantValue:', value);
  const holds = async (self, object = 0) => x.send(self, 'evaluateWithObject:', object);
  return {x, v, ...v, block, map, predicate, expression, evaluate, real, format, constant, holds};
};

test('comparison predicates are built from expressions and report their parts', async t => {
  const s = await setup(t), {x, str} = s;
  const path = await x.send(x.cls('NSExpression'), 'expressionForKeyPath:', await str('name'));
  const make = (type, options, right, modifier = 0) => x.send(x.cls('NSComparisonPredicate'), 'predicateWithLeftExpression:rightExpression:modifier:type:options:', path, right, modifier, type, options);
  const begins = await make(8, 3, await s.constant(await str('Él')));
  assert.equal(await s.format(begins), 'name BEGINSWITH[cd] "Él"');
  assert.equal(await s.holds(begins, await s.map({name: await str('elena')})), 1);
  assert.equal(await s.holds(begins, await s.map({name: await str('helena')})), 0);
  assert.deepEqual([await x.send(begins, 'predicateOperatorType'), await x.send(begins, 'options'), await x.send(begins, 'comparisonPredicateModifier'), await x.send(begins, 'customSelector')], [8, 3, 0, 0]);
  assert.equal(await s.text(await x.send(await x.send(begins, 'leftExpression'), 'keyPath')), 'name');
  assert.equal(await s.text(await x.send(await x.send(begins, 'rightExpression'), 'constantValue')), 'Él');
  const between = await make(100, 0, await s.expression('{2, 4}'));
  assert.deepEqual([await s.holds(between, await s.map({name: await s.number(3)})), await s.holds(between, await s.map({name: await s.number(5)}))], [1, 0]);
  const all = await make(2, 0, await s.constant(await s.number(1)), 1);
  assert.equal(await s.format(all), 'ALL name > 1');
  assert.equal(await s.holds(all, await s.map({name: await s.array([await s.number(2), await s.number(1)])})), 0);
  const custom = await x.send(await x.send(x.cls('NSComparisonPredicate'), 'alloc'), 'initWithLeftExpression:rightExpression:customSelector:', path, await s.constant(await str('.png')), x.sel('hasSuffix:'));
  assert.deepEqual([await x.send(custom, 'predicateOperatorType'), await x.send(custom, 'customSelector')], [11, x.sel('hasSuffix:')]);
  assert.equal(await s.holds(custom, await s.map({name: await str('a.png')})), 1);
  await x.send(custom, 'release');
  await assert.rejects(make(4, 0, 0), /needs two expressions/);
});

test('parsed predicates expose their class, parts and format', async t => {
  const s = await setup(t), {x} = s;
  const is = async (object, name) => x.send(object, 'isKindOfClass:', x.cls(name));
  const both = await s.predicate('(a = 1 || b <> %@) && !(NONE c.d IN[c] {"x", \'y"\'})', await s.str('z'));
  assert.equal(await s.format(both), '(a == 1 OR b != "z") AND (NOT (NOT ANY c.d IN[c] {"x", "y\\""}))');
  assert.equal(await is(both, 'NSCompoundPredicate'), 1);
  assert.equal(await x.send(both, 'compoundPredicateType'), 1);
  const [either, negated] = await s.list(await x.send(both, 'subpredicates'));
  assert.deepEqual([await x.send(either, 'compoundPredicateType'), await x.send(negated, 'compoundPredicateType')], [2, 0]);
  const [first] = await s.list(await x.send(either, 'subpredicates'));
  assert.equal(await is(first, 'NSComparisonPredicate'), 1);
  assert.equal(await s.text(await x.send(first, 'description')), 'a == 1');
  const same = await s.predicate(await s.format(both));
  assert.equal(await x.send(same, 'isEqual:', both), 1);
  assert.equal(await x.send(same, 'hash'), await x.send(both, 'hash'));
  const joined = await x.send(await x.send(x.cls('NSCompoundPredicate'), 'alloc'), 'initWithType:subpredicates:', 2, await s.array([first, both]));
  assert.equal(await x.send(await x.send(joined, 'subpredicates'), 'objectAtIndex:', 1), both);
  assert.equal(await s.holds(joined, await s.map({a: await s.number(1)})), 1);
  await x.send(joined, 'release');
  await assert.rejects(s.predicate('a == '), /Unable to parse the format string "a == "/);
});

test('substitution variables bind when evaluating or make a new predicate', async t => {
  const s = await setup(t), {x} = s;
  const template = await s.predicate('name == $NAME AND age > $AGE');
  const bindings = await s.map({NAME: await s.str('Ann'), AGE: await s.number(3)});
  const ann = await s.map({name: await s.str('Ann'), age: await s.number(4)});
  assert.equal(await x.send(template, 'evaluateWithObject:substitutionVariables:', ann, bindings), 1);
  const bound = await x.send(template, 'predicateWithSubstitutionVariables:', bindings);
  assert.equal(await s.format(bound), 'name == "Ann" AND age > 3');
  assert.equal(await s.holds(bound, ann), 1);
  const compound = await x.send(x.cls('NSCompoundPredicate'), 'notPredicateWithSubpredicate:', template);
  assert.equal(await s.holds(await x.send(compound, 'predicateWithSubstitutionVariables:', bindings), ann), 0);
  const missing = await s.map({NAME: await x.send(x.cls('NSNull'), 'null'), AGE: await s.number(3)});
  assert.equal(await s.format(await x.send(template, 'predicateWithSubstitutionVariables:', missing)), 'name == nil AND age > 3');
  await assert.rejects(s.holds(template, ann), /Can't get value for 'NAME'/);
});

test('expression functions keep integer arithmetic and compute statistics', async t => {
  const s = await setup(t), {x} = s;
  const value = async (format, object = 0) => s.real(await s.evaluate(await s.expression(format), object));
  const results = {'1 + 2 * 3': 7, '(1 + 2) * 3': 9, '7 / 2': 3, '7 / 2.0': 3.5, '4.0 / 2 / 4': 0.5, '2 ** 10': 1024, '-3 - -1': -2, '10 - 3 - 2': 5, '3000000000 * 2': 6e9, 'sqrt(16)': 4, 'modulus:by:(7, 4)': 3, 'bitwiseXor:with:(6, 3)': 5, 'sum({1, 2, 3.5})': 6.5, 'average({1, 2})': 1.5, 'median({5, 1, 9, 3})': 4, 'stddev({2, 4, 4, 4, 5, 5, 7, 9})': 2, 'max({3, 9, 4})': 9, 'min(3, 9, 2)': 2, 'count({1, 1})': 2, 'floor(-1.5)': -2, 'CAST("12", "NSNumber")': 12};
  for (const [format, expected] of Object.entries(results)) assert.equal(await value(format), expected, format);
  assert.equal(await s.text(await s.evaluate(await s.expression('uppercase("abc")'))), 'ABC');
  assert.deepEqual(await Promise.all((await s.list(await s.evaluate(await s.expression('mode({1, 2, 2, 3, 3})')))).map(s.real)), [2, 3]);
  const total = await x.send(x.cls('NSExpression'), 'expressionForFunction:arguments:', await s.str('sum:'), await s.array([await s.expression('scores')]));
  const scores = await s.map({scores: await s.array([await s.number(4), await s.number(5)])});
  assert.equal(await s.real(await s.evaluate(total, scores)), 9);
  assert.deepEqual([await x.send(total, 'expressionType'), await s.text(await x.send(total, 'function')), await s.format(total)], [4, 'sum:', 'sum:(scores)']);
  assert.equal(await value('scores[1] + scores[SIZE] + scores[FIRST]', scores), 11);
  assert.equal(await s.holds(await s.predicate('(scores[0] + 1) * 2 == 10 AND scores.@count == 2'), scores), 1);
  assert.equal(await s.format(await s.expression('(a + b) * c[0]')), '(a + b) * c[0]');
  await assert.rejects(async () => x.send(x.cls('NSExpression'), 'expressionForFunction:arguments:', await s.str('frobnicate:'), 0), /Unable to parse function name 'frobnicate:'/);
  await assert.rejects(value('1 + "a"'), /must be numbers/);
  const half = await x.send(x.cls('NSNumber'), 'numberWithDouble:', ...doubleWords(0.5));
  assert.equal(await s.real(await s.evaluate(await s.expression('%@ + 1', half))), 1.5);
});

test('subqueries, set expressions, messages and blocks evaluate', async t => {
  const s = await setup(t, async ([, object, args, context], x) => x.send(await x.send(args, 'objectAtIndex:', 0), 'stringByAppendingString:', context ? await x.send(context, 'objectForKey:', object) : object)), {x} = s;
  const kid = async (name, age) => s.map({name: await s.str(name), age: await s.number(age)});
  const parent = await s.map({limit: await s.number(5), kids: await s.array([await kid('a', 3), await kid('b', 8), await kid('c', 9)])});
  const query = await s.expression('SUBQUERY(kids, $kid, $kid.age > limit).name');
  assert.deepEqual(await s.texts(await s.evaluate(query, parent)), ['b', 'c']);
  assert.equal(await s.holds(await s.predicate('SUBQUERY(kids, $k, $k.age > 5 AND $k.name != "b").@count == 1'), parent), 1);
  const set = async format => (await s.texts(await x.send(await s.evaluate(await s.expression(format)), 'allObjects'))).sort();
  assert.deepEqual([await set('{"a", "b"} UNION {"b", "c"}'), await set('{"a", "b"} INTERSECT {"b", "c"}'), await set('{"a", "b"} MINUS {"b", "c"}')], [['a', 'b', 'c'], ['b'], ['a']]);
  const message = await s.expression('FUNCTION(name, "stringByAppendingString:", "!")');
  assert.equal(await s.text(await s.evaluate(message, await kid('d', 1))), 'd!');
  const operand = await x.send(message, 'operand');
  assert.deepEqual([await x.send(operand, 'expressionType'), await x.send(await x.send(message, 'arguments'), 'count')], [3, 1]);
  const block = await x.send(x.cls('NSExpression'), 'expressionForBlock:arguments:', s.block, await s.array([await s.constant(await s.str('hi '))]));
  assert.equal(await x.send(block, 'expressionType'), 19);
  assert.equal(await s.text(await s.evaluate(block, await s.str('you'))), 'hi you');
  assert.equal(await s.text(await s.evaluate(block, await s.str('you'), await s.map({you: await s.str('all')}))), 'hi all');
  await assert.rejects(x.send(block, 'keyPath'), /-keyPath is not defined/);
});

test('block predicates see the bindings', async t => {
  const s = await setup(t, async ([, object, bindings], x) => bindings ? x.send(object, 'isEqual:', await x.send(bindings, 'objectForKey:', object)) : 1), {x} = s;
  const block = await x.send(x.cls('NSPredicate'), 'predicateWithBlock:', s.block), key = await s.str('k');
  assert.equal(await s.holds(block, key), 1);
  const bindings = await s.map({k: await s.str('other')});
  assert.equal(await x.send(block, 'evaluateWithObject:substitutionVariables:', key, bindings), 0);
  const negated = await x.send(x.cls('NSCompoundPredicate'), 'notPredicateWithSubpredicate:', block);
  assert.equal(await x.send(negated, 'evaluateWithObject:substitutionVariables:', key, bindings), 1);
  assert.match(await s.format(negated), /^NOT BLOCKPREDICATE\(0x/);
});
