import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fixture} from './fixture.mjs';
import {referenceClasses} from './reference-classes.mjs';
import {DEMANDED, demandedFrameworks} from '../../src/runtime/ios/frameworks/catalog.ts';
import {dataSymbolNames} from '../../src/runtime/ios/objc/exported-data.ts';

const wanted = name => demandedFrameworks([{name, library: null}]).map(framework => framework.name);
const CLASS = '_OBJC_CLASS_$_', DOCUMENTS = 'RetroveTextDocuments';
const classes = x => x.objc.hostClasses().map(({name}) => `${CLASS}${name}`);
const names = x => new Set([...classes(x), ...Object.keys(x.objc.funcs), ...dataSymbolNames(), ...x.objc.demanded.stringNames()]);

test('an app that uses any name of a framework loads it, and no other name does', async t => {
  const x = await fixture(t), main = names(x), known = new Set([...await referenceClasses(), DOCUMENTS]);
  for (const name of main) assert.deepEqual(wanted(name), [], `${name} is always there`);
  for (const framework of DEMANDED) {
    const before = names(x);
    await x.objc.demanded.install([framework]);
    const added = [...names(x)].filter(name => !before.has(name));
    assert.ok(added.length, `${framework.name} adds nothing`);
    for (const name of added) {
      const own = name.startsWith(CLASS) && !known.has(name.slice(CLASS.length));
      assert.deepEqual(wanted(name), own ? [] : [framework.name], name);
    }
  }
});

test('each framework outside the main bundle has a file name the app shell leaves out', async () => {
  const source = await readFile(new URL('../../src/runtime/ios/frameworks/catalog.ts', import.meta.url), 'utf8');
  const modules = [...source.matchAll(/import\("([^"]+)"\)/g)].map(([, path]) => path);
  assert.equal(modules.length, DEMANDED.length);
  for (const path of modules) assert.match(path, /\/framework-[a-z-]+$/);
});
