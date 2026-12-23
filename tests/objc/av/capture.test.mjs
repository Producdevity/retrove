import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {avFixture, time} from './fixture.mjs';

const open = async (t, name) => { const x = await avFixture(t); return {...x, output: await x.send(x.cls(name), 'new')}; };

test('a session without a device takes outputs, which never get a connection', async t => {
  const {output, ...x} = await open(t, 'AVCaptureVideoDataOutput'), session = await x.send(x.cls('AVCaptureSession'), 'new');
  assert.equal(await x.send(session, 'canAddOutput:', output), 1);
  await x.send(session, 'addOutput:', output);
  assert.equal(await x.send(session, 'canAddOutput:', output), 0);
  assert.equal(await x.send(session, 'canAddOutput:', session), 0);
  assert.deepEqual(await x.list(await x.send(session, 'outputs')), [output]);
  assert.equal(await x.send(output, 'connectionWithMediaType:', await x.str('vide')), 0);
  assert.equal(await x.send(output, 'videoSettings'), 0);
  await x.send(session, 'startRunning');
  assert.equal(await x.send(session, 'isRunning'), 0);
  await x.send(session, 'removeOutput:', output);
  assert.deepEqual(await x.list(await x.send(session, 'outputs')), []);
  await assert.rejects(x.send(output, 'setSampleBufferDelegate:queue:', session, 0), /NULL queue/);
});
test('stills and movies cannot be taken', async t => {
  const {output, ...x} = await open(t, 'AVCaptureStillImageOutput'), movie = await x.send(x.cls('AVCaptureMovieFileOutput'), 'new');
  await assert.rejects(x.send(output, 'captureStillImageAsynchronouslyFromConnection:completionHandler:', 0, 0), /invalid connection/);
  await assert.rejects(x.send(movie, 'startRecordingToOutputFileURL:recordingDelegate:', 0, 0), /no active\/enabled connections/);
  await x.send(movie, 'setMaxRecordedDuration:', ...time(60, 1));
  assert.equal(x.seconds(await x.structure(movie, 'maxRecordedDuration', 6)), 60);
  assert.equal(x.seconds(await x.structure(movie, 'movieFragmentInterval', 6)), 10);
  await x.send(movie, 'release');
});
test('no code can be scanned', async t => {
  const {output, ...x} = await open(t, 'AVCaptureMetadataOutput'), types = await x.send(x.cls('NSArray'), 'arrayWithObject:', await x.str('org.iso.QRCode'));
  assert.deepEqual(await x.list(await x.send(output, 'availableMetadataObjectTypes')), []);
  await assert.rejects(x.send(output, 'setMetadataObjectTypes:', types), /Unsupported type found/);
  assert.equal(await x.f('_NSClassFromString', await x.str('AVMetadataMachineReadableCodeObject')), x.cls('AVMetadataMachineReadableCodeObject'));
});
