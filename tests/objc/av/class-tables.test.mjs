import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {installedMethods, listedMethods} from '../../../src/runtime/ios/frameworks/deferred.ts';
import {AvRegistry} from '../../../src/runtime/ios/avfoundation/state.ts';
import {ReadingClasses} from '../../../src/runtime/ios/avfoundation/reading/classes.ts';
import {SpeechClasses} from '../../../src/runtime/ios/avfoundation/speech/classes.ts';
import {installSpeech} from '../../../src/runtime/ios/avfoundation/speech/install.ts';
import {CaptureClasses} from '../../../src/runtime/ios/avfoundation/capture/classes.ts';
import {installCaptureOutputs} from '../../../src/runtime/ios/avfoundation/capture/outputs.ts';
import {installReading} from '../../../src/runtime/ios/avfoundation/reading/install.ts';

const host = {media: () => ({host: {foundation: {}}})};
for (const [name, classes, install] of [['reading', ReadingClasses, installReading], ['speech', SpeechClasses, installSpeech], ['capture', CaptureClasses, installCaptureOutputs]])
  test(`the ${name} classes list exactly the methods that their code has`, () => {
    assert.deepEqual(listedMethods(classes).sort(), installedMethods(install(host, new AvRegistry())).sort());
  });
