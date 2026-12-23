import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

/** A runtime fixture with scratch words and guest callbacks for the CoreMedia and CoreVideo tests. */
export async function mediaFixture(t, options = {}, page = {}) {
  const handlers = new Map();
  const x = await fixture(t, (pc, args) => handlers.get(pc)?.(...args), page.bundle ?? new Map(), options, page);
  const signed = value => value | 0;
  const callback = handler => {const at = 0x41000000 + handlers.size * 4; handlers.set(at, handler); return at;};
  const words = (...values) => {const at = x.heap.zero(Math.max(values.length, 1) * 4); values.forEach((v, i) => x.write(at + i * 4, v)); return at;};
  const bytes = (...values) => {const at = x.heap.zero(Math.max(values.length, 1)); x.cpu.write(at, Uint8Array.from(values)); return at;};
  /** Calls a function whose last argument receives a created object. */
  const create = async (name, ...args) => {
    const out = words(0xdead), status = signed(await x.f(name, ...args, out));
    return status ? status : x.read(out);
  };
  const constant = name => x.read(x.objc.resolveData('_' + name));
  const status = async (name, ...args) => signed(await x.f(name, ...args));
  const release = pointer => x.f('_CFRelease', pointer);
  const retains = pointer => x.f('_CFGetRetainCount', pointer);
  const get = (at, count) => [...x.cpu.read(at, count)];
  const readWords = (at, count) => Array.from({length: count}, (_, i) => x.read(at + i * 4));
  return {...x, ...guestValues(x), callback, words, bytes, create, constant, status, release, retains, get, readWords};
}
