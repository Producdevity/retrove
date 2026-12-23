import {expect, test} from 'vite-plus/test';
import {RemoteService} from '../src/runtime/ios/threads/remote-service.ts';
import {ThreadRegisters} from '../src/runtime/ios/threads/thread-registers.ts';
import {ThreadTable} from '../src/runtime/ios/threads/thread-table.ts';
import {ThreadTurns} from '../src/runtime/ios/threads/thread-turns.ts';

test('a paused wait that fails leaves the thread that polled it current', async () => {
  const cpu = {saveState: () => ({}), restoreState() {}, freeState() {}}, main = {id: 1}, thread = {id: 2, done: false, remote: {}};
  const table = {current: main, main, workers: new Map([[thread.id, thread]]), poll: ThreadTable.prototype.poll}, registers = new ThreadRegisters(cpu, table, 0), turns = new ThreadTurns(registers, "slices"), polled = [];
  const service = new RemoteService(cpu, table, {}, registers, {holds: () => false}, turns, {serviceGraphics() {}, serviceHeap() {}, acknowledge() {}});
  service.connected = {step() {}, nested() {}, fault() {}};
  thread.wait = () => { polled.push(table.current.id); throw new Error('the wait failed'); };
  void turns.pause(thread);
  await expect(service.service()).rejects.toThrow('the wait failed');
  expect(polled).toEqual([2]);
  expect(table.current).toBe(main);
});
