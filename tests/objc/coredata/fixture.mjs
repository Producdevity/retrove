import assert from 'node:assert/strict';
import {vi} from 'vite-plus/test';
import {fixture} from '../fixture.mjs';
import {withFramework} from '../framework.mjs';
import {guestValues} from '../guest-values.mjs';
import {doubleFromBits, doubleWords} from '../../../src/runtime/ios/abi/scalars.ts';
import {BlockFlag} from '../../../src/runtime/ios/threads/block-runtime.ts';
import {dispatchImports} from '../../../src/runtime/ios/threads/dispatch.ts';
import {fileImports} from '../../../src/runtime/ios/libc/files/index.ts';
import {loadSqlite} from '../../../src/runtime/sqlite/engine.ts';
import {databaseStorage, guestFiles} from '../../../src/runtime/sqlite/guest-files.ts';
import {guestSqlite} from '../../../src/runtime/sqlite/sqlite.ts';
import {SharedDatabases} from '../../../src/runtime/sqlite/shared/databases.ts';
import {memoryStorage} from '../../memory-storage.mjs';

// The app fetches SQLite's code; tests read the build made for Node.
vi.mock('../../../web/vendor/sqlite3.mjs', () => import('../../../web/vendor/sqlite3-node.mjs'));

export const Type = {Integer16: 100, Integer32: 200, Integer64: 300, Decimal: 400, Double: 500, Float: 600, String: 700, Boolean: 800, Date: 900, Binary: 1000, Transformable: 1800};
export const Rule = {NoAction: 0, Nullify: 1, Cascade: 2, Deny: 3};
export const FOLDER = '/Documents';
export const D = doubleWords;
const BLOCK_CODE = 0x9001, NO_SPACE = 28;
const cString = (cpu, at) => { const bytes = []; for (let byte; (byte = cpu.read(at + bytes.length, 1)[0]);) bytes.push(byte); return new TextDecoder().decode(Uint8Array.from(bytes)); };
export const split = value => {
  assert.equal(typeof value, 'bigint');
  return [Number(value & 0xffffffffn), Number(value >> 32n)];
};

/** An app that links Core Data. `classes` maps a class name to [base, {selector: run | [run, types]}, properties]. */
export async function coreData(t, {files = new Map(), classes = {}, storage = memoryStorage()} = {}) {
  const blocks = new Map(), handlers = new Map(), workers = [], thread = {id: 1, last: 1}, disk = {refuses: () => false, delays: () => false, changed: async () => {}};
  disk.started = new Promise(done => { disk.begin = done; });
  let sys, databases;
  const options = (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {}, has: path => files.has(path), read: async path => files.get(path), entries: new Map([...files].map(([path, bytes]) => [path, {size: bytes.length}]))};
    const libc = fileImports(cpu, ipa, heap, () => errno, () => {}, storage);
    sys = {
      funcs: {...libc, ___error: () => errno}, readFile: libc.readFile, replaceFile: libc.replaceFile, identifyFile: libc.identifyFile,
      // Tests refuse or slow down the writes to the files `disk.refuses` or `disk.delays` picks.
      replaceFiles: async changes => {
        const paths = changes.flatMap(({path, without}) => [path, ...without.map(suffix => path + suffix)]);
        if (paths.some(path => disk.refuses(path))) return NO_SPACE;
        if (paths.some(path => disk.delays(path))) disk.begin?.(), await new Promise(done => setTimeout(done, 5));
        const versions = await libc.replaceFiles(changes);
        for (const path of paths) await disk.changed(path);
        return versions;
      },
    };
    // `disk.changed` hears of every write and deletion.
    sys.funcs._unlink = async args => {
      const at = args(0), path = cString(cpu, at);
      if (disk.refuses(path)) return -1;
      const result = await libc._unlink(() => at);
      await disk.changed(path);
      return result;
    };
    const wait = async poll => { while (poll() === undefined) await new Promise(done => setTimeout(done, 0)); };
    databases = new SharedDatabases({...databaseStorage(sys), engine: loadSqlite, wait, warn: () => {}});
    return {sys, threads, databases};
  };
  // Threads run when a test drains them; the queues that start them are the runtime's own.
  const spawnDetached = (fn, args, exited) => { workers.push({id: ++thread.last, fn, args, exited}); return thread.last; };
  const threads = {funcs: {_pthread_self: () => thread.id, _pthread_main_np: () => Number(thread.id === 1)}, stackBottom: 0, spawnDetached, onExit: () => {}};
  const call = async (pc, args) => {
    const block = pc === BLOCK_CODE ? blocks.get(args[0]) : undefined;
    if (block) return (await block(...args.slice(1))) ?? 0;
    const handler = handlers.get(pc);
    if (!handler) throw Error(`Unexpected guest call at ${pc.toString(16)}`);
    return (await handler(...args)) ?? 0;
  };
  const x = await fixture(t, call, files, options);
  await withFramework(x, 'CoreData');
  const dispatch = dispatchImports(x.cpu, x.heap, threads, call, x.objc);
  x.objc.setDispatch(dispatch);
  let next = 0xa000;
  const code = run => { const pc = next += 0x10; handlers.set(pc, run); return pc; };
  const {cpu, heap, read, write} = x;
  const base = name => typeof name === 'string' ? x.cls(name) : name;
  const defined = {};
  for (const [name, [parent, methods, properties = {}]] of Object.entries(classes)) {
    const list = Object.entries(methods).map(([selector, body]) => { const [run, types] = Array.isArray(body) ? body : [body, '@@:']; return [selector, code(run), types]; });
    const cls = defined[name] = x.instance(name, list, [], defined[parent] ?? base(parent));
    const entries = Object.entries(properties), at = heap.zero(8 + entries.length * 8);
    write(at, 8); write(at + 4, entries.length);
    entries.forEach(([property, attributes], i) => { write(at + 8 + i * 8, heap.string(property)); write(at + 12 + i * 8, heap.string(attributes)); });
    write(read(cls + 16) + 36, at);
  }
  if (Object.keys(defined).length) x.install({'__objc_classlist': Object.values(defined)});
  const values = guestValues(x);
  const {send, cls} = x;
  const make = async (name, initializer = 'init', ...args) => send(await send(base(name), 'alloc'), initializer, ...args);
  const io = guestFiles(sys);
  const sqlite = guestSqlite(cpu, heap, databases, call, () => 0, () => {});
  /** The app's own connection to a database: runs SQL and returns [code, first integer]. */
  const plain = async path => {
    const slot = heap.zero(4), run = (name, ...args) => sqlite[`_sqlite3_${name}`](index => args[index] ?? 0);
    assert.equal(await run('open', heap.string(path), slot), 0);
    const db = read(slot);
    return {
      run: async sql => run('exec', db, heap.string(sql), 0, 0, 0),
      number: async sql => {
        assert.equal(await run('prepare_v2', db, heap.string(sql), -1, slot, 0), 0);
        const statement = read(slot);
        try { return [await run('step', statement), await run('column_int', statement, 0)]; } finally { await run('finalize', statement); }
      },
      close: () => run('close', db),
    };
  };
  const kit = {
    ...x, ...values, storage, disk, databases, plain, workers, thread, dispatch, make, code, defined, handlers,
    D, readFile: io.readFile, writeFile: io.writeFile,
    double: async (self, selector, ...args) => doubleFromBits(...split(await send(self, selector, ...args))),
    numberOf: value => send(cls('NSNumber'), 'numberWithInt:', value),
    doubleNumber: value => send(cls('NSNumber'), 'numberWithDouble:', ...D(value)),
    date: seconds => send(cls('NSDate'), 'dateWithTimeIntervalSinceReferenceDate:', ...D(seconds)),
    data: async bytes => { const at = heap.alloc(Math.max(1, bytes.length)); cpu.write(at, bytes); return send(cls('NSData'), 'dataWithBytes:length:', at, bytes.length); },
    bytesOf: async data => x.cpu.read(await send(data, 'bytes'), await send(data, 'length')).slice(),
    dictionary: async entries => { const result = await send(cls('NSMutableDictionary'), 'dictionary'); for (const [key, value] of Object.entries(entries)) await send(result, 'setObject:forKey:', value, await values.str(key)); return result; },
    entry: async (dictionary, key) => send(dictionary, 'objectForKey:', await values.str(key)),
    keys: async dictionary => (await Promise.all((await kit.list(await send(dictionary, 'allKeys'))).map(kit.text))).sort(),
    members: async set => kit.list(await send(set, 'allObjects')),
    get: async (object, key) => send(object, 'valueForKey:', await values.str(key)),
    set: async (object, key, value) => send(object, 'setValue:forKey:', value, await values.str(key)),
    getText: async (object, key) => { const value = await kit.get(object, key); return value ? kit.text(value) : null; },
    getNumber: async (object, key) => { const value = await kit.get(object, key); return value ? kit.double(value, 'doubleValue') : null; },
    url: async path => send(cls('NSURL'), 'fileURLWithPath:', await values.str(path)),
    /** A guest block that runs `run(...words)`. */
    block: run => { const pointer = heap.zero(20); write(pointer + 4, BlockFlag.Global); write(pointer + 12, BLOCK_CODE); blocks.set(pointer, run); return pointer; },
    predicate: async (format, ...args) => send(cls('NSPredicate'), 'predicateWithFormat:argumentArray:', await values.str(format), await values.array(args)),
    sort: async (key, ascending = 1) => send(cls('NSSortDescriptor'), 'sortDescriptorWithKey:ascending:', await values.str(key), ascending),
    raises: async (task, pattern) => assert.rejects(task, pattern),
    /** Calls `run(errorSlot)` and returns [result, error]. */
    failing: async run => { const slot = heap.zero(4), result = await run(slot); return [result, read(slot)]; },
    code32: async error => (await send(error, 'code')) | 0,
    /** Collects a notification's payloads. */
    observe: async (name, object = 0) => {
      const seen = [], symbol = read(x.objc.resolveData(`_${name}`));
      const center = await send(cls('NSNotificationCenter'), 'defaultCenter');
      await send(center, 'addObserverForName:object:queue:usingBlock:', symbol, object, 0, kit.block(async note => { const info = await send(note, 'userInfo'), copy = {}; for (const key of info ? await kit.list(await send(info, 'allKeys')) : []) { const value = await send(info, 'objectForKey:', key); copy[await kit.text(key)] = await send(value, 'respondsToSelector:', x.sel('allObjects')) ? await kit.members(value) : value; } seen.push({object: await send(note, 'object'), info, ...copy}); }));
      return seen;
    },
    /** Runs what was sent to dispatch queues. */
    drain: async () => {
      for (let ran = true; ran;) {
        ran = await dispatch.pollMain();
        for (const {id, fn, args, exited} of workers.splice(0)) { ran = true; await kit.on(id, async () => { await call(fn, args); await exited(); }); }
      }
    },
    on: async (id, work) => { const before = thread.id; thread.id = id; try { return await work(); } finally { thread.id = before; } },
  };
  return kit;
}

/** Builds a model in code from {Entity: {class, abstract, parent, attributes: {name: Type | {type, ...}}, relationships: {name: {to, inverse, many, ordered, rule, min, max}}}}. */
export async function codeModel(x, spec) {
  const {send, str, make, array} = x, entities = {}, relationships = {};
  for (const [name, {class: className, abstract, renaming}] of Object.entries(spec)) {
    const entity = entities[name] = await make('NSEntityDescription');
    await send(entity, 'setName:', await str(name));
    if (className) await send(entity, 'setManagedObjectClassName:', await str(className));
    if (abstract) await send(entity, 'setAbstract:', 1);
    if (renaming) await send(entity, 'setRenamingIdentifier:', await str(renaming));
  }
  for (const [name, {attributes = {}, relationships: related = {}}] of Object.entries(spec)) {
    const properties = [];
    for (const [key, value] of Object.entries(attributes)) {
      const options = typeof value === 'number' ? {type: value} : value;
      const attribute = await make('NSAttributeDescription');
      await send(attribute, 'setName:', await str(key));
      await send(attribute, 'setAttributeType:', options.type);
      if (options.required) await send(attribute, 'setOptional:', 0);
      if (options.transient) await send(attribute, 'setTransient:', 1);
      if (options.indexed) await send(attribute, 'setIndexed:', 1);
      if (options.default) await send(attribute, 'setDefaultValue:', await options.default(x));
      if (options.transformer) await send(attribute, 'setValueTransformerName:', await str(options.transformer));
      if (options.renaming) await send(attribute, 'setRenamingIdentifier:', await str(options.renaming));
      if (options.validate) await send(attribute, 'setValidationPredicates:withValidationWarnings:', await array(await Promise.all(options.validate.map(format => x.predicate(format)))), await array(await Promise.all(options.validate.map(str))));
      properties.push(attribute);
    }
    for (const [key, options] of Object.entries(related)) {
      const relationship = relationships[`${name}.${key}`] = await make('NSRelationshipDescription');
      await send(relationship, 'setName:', await str(key));
      await send(relationship, 'setDestinationEntity:', entities[options.to]);
      await send(relationship, 'setDeleteRule:', options.rule ?? Rule.Nullify);
      await send(relationship, 'setMaxCount:', options.many ? options.max ?? 0 : 1);
      if (options.min) await send(relationship, 'setMinCount:', options.min);
      if (options.required) await send(relationship, 'setOptional:', 0);
      if (options.ordered) await send(relationship, 'setOrdered:', 1);
      if (options.renaming) await send(relationship, 'setRenamingIdentifier:', await str(options.renaming));
      properties.push(relationship);
    }
    await send(entities[name], 'setProperties:', await array(properties));
  }
  for (const [name, {relationships: related = {}}] of Object.entries(spec))
    for (const [key, {to, inverse}] of Object.entries(related))
      if (inverse) await send(relationships[`${name}.${key}`], 'setInverseRelationship:', relationships[`${to}.${inverse}`]);
  for (const name of Object.keys(spec)) {
    const children = Object.keys(spec).filter(child => spec[child].parent === name).map(child => entities[child]);
    if (children.length) await send(entities[name], 'setSubentities:', await array(children));
  }
  const model = await make('NSManagedObjectModel');
  await send(model, 'setEntities:', await array(Object.values(entities)));
  return model;
}
