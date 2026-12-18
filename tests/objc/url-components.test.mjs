import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

async function parse(x, v, text) {
  return x.send(x.cls('NSURLComponents'), 'componentsWithString:', await v.str(text));
}

test('NSURLComponents splits a URL string into decoded and percent-encoded parts', async t => {
  const x = await fixture(t), v = guestValues(x);
  const c = await parse(x, v, 'https://user:p%40ss@example.com:8080/a%20b/c?x=1&y=%C3%A9#frag%21');
  const text = async sel => { const p = await x.send(c, sel); return p ? v.text(p) : null; };
  assert.equal(await text('scheme'), 'https');
  assert.equal(await text('user'), 'user');
  assert.equal(await text('password'), 'p@ss');
  assert.equal(await text('percentEncodedPassword'), 'p%40ss');
  assert.equal(await text('host'), 'example.com');
  assert.equal(await text('path'), '/a b/c');
  assert.equal(await text('percentEncodedPath'), '/a%20b/c');
  assert.equal(await text('query'), 'x=1&y=é');
  assert.equal(await text('percentEncodedQuery'), 'x=1&y=%C3%A9');
  assert.equal(await text('fragment'), 'frag!');
  assert.equal(await v.text(await x.send(await x.send(c, 'port'), 'description')), '8080');
  assert.equal(await text('string'), 'https://user:p%40ss@example.com:8080/a%20b/c?x=1&y=%C3%A9#frag%21');
});

test('NSURLComponents setters percent-encode and absent parts stay nil', async t => {
  const x = await fixture(t), v = guestValues(x);
  const c = await x.send(await x.send(x.cls('NSURLComponents'), 'alloc'), 'init');
  assert.equal(await x.send(c, 'host'), 0);
  assert.equal(await x.send(c, 'port'), 0);
  assert.equal(await v.text(await x.send(c, 'string')), '');
  await x.send(c, 'setScheme:', await v.str('http'));
  await x.send(c, 'setHost:', await v.str('example.com'));
  await x.send(c, 'setPath:', await v.str('/a b'));
  await x.send(c, 'setQuery:', await v.str('q=a b&r=é'));
  await x.send(c, 'setFragment:', await v.str('top'));
  await x.send(c, 'setPort:', await v.number(81));
  assert.equal(await v.text(await x.send(c, 'percentEncodedPath')), '/a%20b');
  assert.equal(await v.text(await x.send(c, 'string')), 'http://example.com:81/a%20b?q=a%20b&r=%C3%A9#top');
  const url = await x.send(c, 'URL');
  assert.equal(await v.text(await x.send(url, 'absoluteString')), 'http://example.com:81/a%20b?q=a%20b&r=%C3%A9#top');
  await x.send(c, 'setPort:', 0);
  await x.send(c, 'setQuery:', 0);
  assert.equal(await v.text(await x.send(c, 'string')), 'http://example.com/a%20b#top');
});

test('NSURLComponents rejects invalid input', async t => {
  const x = await fixture(t), v = guestValues(x);
  assert.equal(await parse(x, v, 'http://exa mple.com/'), 0);
  assert.equal(await parse(x, v, 'http://example.com:99999/'), 0);
  const c = await parse(x, v, 'http://example.com/');
  await assert.rejects(x.send(c, 'setPercentEncodedPath:', await v.str('/a b')));
  await assert.rejects(x.send(c, 'setScheme:', await v.str('1bad')));
  await assert.rejects(x.send(c, 'setPort:', await v.number(70000)));
});

test('NSURLComponents resolves against a base URL, copies and compares', async t => {
  const x = await fixture(t), v = guestValues(x);
  const base = await x.send(x.cls('NSURL'), 'URLWithString:', await v.str('http://example.com/dir/'));
  const c = await parse(x, v, '../file?x=1');
  const url = await x.send(c, 'URLRelativeToURL:', base);
  assert.equal(await v.text(await x.send(url, 'absoluteString')), 'http://example.com/file?x=1');
  const copy = await x.send(c, 'copy');
  assert.equal(await x.send(c, 'isEqual:', copy), 1);
  await x.send(copy, 'setFragment:', await v.str('f'));
  assert.equal(await x.send(c, 'isEqual:', copy), 0);
  const fromUrl = await x.send(await x.send(x.cls('NSURLComponents'), 'alloc'), 'initWithURL:resolvingAgainstBaseURL:', base, 1);
  assert.equal(await v.text(await x.send(fromUrl, 'host')), 'example.com');
});
