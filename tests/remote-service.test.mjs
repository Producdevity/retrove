import {expect, test} from 'vite-plus/test';
import {RemoteService} from '../src/runtime/ios/threads/remote-service.ts';
import {ThreadTurns} from '../src/runtime/ios/threads/thread-turns.ts';

test('a paused wait that fails leaves the thread that polled it current', async () => {
  const cpu = {saveState: () => ({}), restoreState() {}, freeState() {}}, main = {id: 1}, thread = {id: 2, done: false, remote: {}};
  const table = {current: main, workers: new Map([[thread.id, thread]])}, turns = new ThreadTurns(cpu), polled = [];
  const service = new RemoteService(cpu, table, {}, {serviceGraphics() {}, serviceHeap() {}, acknowledge() {}}, turns);
  service.connected = {step() {}, nested() {}};
  void turns.pause(thread, () => { polled.push(table.current.id); throw new Error('the wait failed'); });
  await expect(service.service()).rejects.toThrow('the wait failed');
  expect(polled).toEqual([2]);
  expect(table.current).toBe(main);
});
