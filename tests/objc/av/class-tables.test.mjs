import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {installedMethods, listedMethods} from '../../../src/runtime/ios/objc/deferred.ts';
import {AvRegistry} from '../../../src/runtime/ios/avfoundation/state.ts';
import {ReadingClasses} from '../../../src/runtime/ios/avfoundation/reading/classes.ts';
import {installReading} from '../../../src/runtime/ios/avfoundation/reading/install.ts';

const host = {media: () => ({host: {foundation: {}}})};
for (const [name, classes, install] of [['reading', ReadingClasses, installReading]])
  test(`the ${name} classes list exactly the methods that their code has`, () => {
    assert.deepEqual(listedMethods(classes).sort(), installedMethods(install(host, new AvRegistry())).sort());
  });
