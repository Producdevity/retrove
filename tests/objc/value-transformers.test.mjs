import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function setup(t) {
  const f = await fixture(t), x = {...f, ...guestValues(f)};
  const V = x.cls('NSValueTransformer');
  const named = async name => x.send(V, 'valueTransformerForName:', await x.str(name));
  const bool = value => x.send(x.cls('NSNumber'), 'numberWithBool:', value);
  return {...x, V, named, bool};
}

test('standard transformers are registered under their exported names', async t => {
  const x = await setup(t);
  const negate = await x.named('NSNegateBooleanTransformerName');
  assert.equal(await x.send(await x.send(negate, 'transformedValue:', await x.bool(1)), 'boolValue'), 0);
  assert.equal(await x.send(await x.send(negate, 'reverseTransformedValue:', await x.bool(0)), 'boolValue'), 1);
  assert.equal(await x.send(negate, 'transformedValue:', 0), 0);
  const isNil = await x.named('NSIsNilTransformerName'), isNotNil = await x.named('NSIsNotNilTransformerName');
  assert.equal(await x.send(await x.send(isNil, 'transformedValue:', 0), 'boolValue'), 1);
  assert.equal(await x.send(await x.send(isNil, 'transformedValue:', await x.str('x')), 'boolValue'), 0);
  assert.equal(await x.send(await x.send(isNotNil, 'transformedValue:', await x.str('x')), 'boolValue'), 1);
  assert.equal(await x.send(await x.named('NSIsNilTransformerName'), 'isEqual:', isNil), 1);
  await assert.rejects(x.send(isNil, 'reverseTransformedValue:', 0), /Reverse transformation/);
  assert.equal(await x.send(await x.send(isNil, 'class'), 'allowsReverseTransformation'), 0);
  assert.equal(await x.send(await x.send(negate, 'class'), 'transformedValueClass'), x.cls('NSNumber'));
});

test('keyed unarchive transformer round-trips objects through NSData', async t => {
  const x = await setup(t);
  const keyed = await x.named('NSKeyedUnarchiveFromDataTransformerName');
  const data = await x.send(keyed, 'reverseTransformedValue:', await x.str('payload'));
  assert.equal(await x.send(data, 'isKindOfClass:', x.cls('NSData')), 1);
  assert.equal(await x.text(await x.send(keyed, 'transformedValue:', data)), 'payload');
  assert.equal(await x.send(keyed, 'reverseTransformedValue:', 0), 0);
});

test('custom transformers can be registered, replaced and removed', async t => {
  const x = await setup(t);
  assert.equal(await x.named('Missing'), 0);
  const mine = await x.send(x.V, 'new');
  await x.send(x.V, 'setValueTransformer:forName:', mine, await x.str('Mine'));
  assert.equal(await x.named('Mine'), mine);
  assert.equal(await x.send(mine, 'transformedValue:', mine), mine);
  assert.ok((await x.texts(await x.send(x.V, 'valueTransformerNames'))).includes('Mine'));
  await x.send(x.V, 'setValueTransformer:forName:', 0, await x.str('Mine'));
  assert.equal(await x.named('Mine'), 0);
});
