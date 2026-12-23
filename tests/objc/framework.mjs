import assert from 'node:assert/strict';
import {DEMANDED} from '../../src/runtime/ios/frameworks/catalog.ts';

/** Installs a framework that apps load on demand into a runtime fixture. */
export async function withFramework(x, name) {
  const framework = DEMANDED.find(each => each.name === name);
  assert.ok(framework, `No framework ${name}`);
  await x.objc.demanded.install([framework]);
  return x;
}
/** The text of an exported NSString constant. */
export const constant = async (x, symbol) => x.text(x.read(x.objc.resolveData(symbol)));
