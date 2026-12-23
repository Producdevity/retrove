import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {typeIdOf} from '../../src/runtime/ios/foundation/core-foundation/type-functions.ts';

test('the type of common objects is found before media classes are asked', () => {
  for (const name of ['NSString', 'NSArray', 'NSDictionary']) {
    const asked = [];
    typeIdOf({quartzTypeId: () => undefined, isKind: (_pointer, type) => { asked.push(type); return type === name; }}, 1);
    assert.equal(asked.at(-1), name);
    assert.deepEqual(asked.filter(type => /^(CMBufferQueue|CMSimpleQueue|CMClock|CMTimebase|CMMemoryPool|MTAudioProcessingTap)$/.test(type)), []);
  }
});
