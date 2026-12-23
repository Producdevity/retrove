import {readFile} from 'node:fs/promises';

/** The names of the public classes of iOS 7.1. */
export async function referenceClasses() {
  const {frameworks} = JSON.parse(await readFile(new URL('../../src/runtime/ios/coverage/ios-api.json', import.meta.url), 'utf8'));
  return frameworks.flatMap(({classes}) => Object.keys(classes));
}
