import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function describing(t, call) {
  const x = await fixture(t, call), v = guestValues(x);
  const format = async object => v.text(await x.send(x.cls('NSString'), 'stringWithFormat:', await v.str('%@'), object));
  return {...x, ...v, format};
}
test('%@ asks an app object for its own description, inside collections too', async t => {
  let answer = 0;
  const x = await describing(t, () => answer), player = x.instance('Player', [['description', 0x7100]]);
  answer = await x.str('Player One');
  x.install({__objc_classlist: [player]});
  const self = await x.send(player, 'new');
  const deferred = await x.send(x.cls('NSString'), 'stringWithFormat:', await x.str('%@!'), self);
  assert.equal(await x.text(deferred), 'Player One!');
  assert.match(await x.format(await x.array([self])), /^\(\n +"Player One"\n\)$/);
});
test('%@ prints classes, nil, NSNull, errors and identifiers as iOS does', async t => {
  const x = await describing(t);
  assert.equal(await x.format(x.cls('UIView')), 'UIView');
  assert.equal(await x.format(0), '(null)');
  assert.equal(await x.format(await x.send(x.cls('NSNull'), 'null')), '<null>');
  const error = await x.send(x.cls('NSError'), 'errorWithDomain:code:userInfo:', await x.str('Shop'), 3, 0);
  assert.match(await x.format(error), /^Error Domain=Shop Code=3 /);
  const uuid = await x.send(x.cls('NSUUID'), 'UUID');
  assert.match(await x.format(uuid), /^<__NSConcreteUUID 0x[0-9a-f]+> [0-9A-F-]{36}$/);
});
