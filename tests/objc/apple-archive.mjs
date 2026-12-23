import { parsePlist } from '../../src/runtime/formats/plist/index.ts';
import { ArchiveReference } from '../../src/runtime/ios/foundation/archives/graph.ts';

/** The XML form of a reference to another entry of `$objects`. */
export const uid = index => ({ 'CF$UID': index });
/** The entry that describes a class, from the class itself up. */
export const described = (...classes) => ({ $classname: classes[0], $classes: classes });

const escape = text => text.replace(/[<>&]/g, character => `&#${character.charCodeAt(0)};`);
function xml(value) {
  if (value instanceof Uint8Array) return `<data>${btoa(String.fromCharCode(...value))}</data>`;
  if (Array.isArray(value)) return `<array>${value.map(xml).join('')}</array>`;
  if (typeof value === 'number') return Number.isInteger(value) ? `<integer>${value}</integer>` : `<real>${value}</real>`;
  if (typeof value === 'boolean') return `<${value}/>`;
  if (typeof value === 'string') return `<string>${escape(value)}</string>`;
  return `<dict>${Object.entries(value).map(([key, field]) => `<key>${escape(key)}</key>${xml(field)}`).join('')}</dict>`;
}
/** A keyed archive of exactly these entries after `$null`; the first one is the root. */
export function archiveOf(...entries) {
  const archive = { $archiver: 'NSKeyedArchiver', $version: 100000, $top: { root: uid(1) }, $objects: ['$null', ...entries] };
  return new TextEncoder().encode(`<?xml version="1.0"?><plist version="1.0">${xml(archive)}</plist>`);
}

/** Reads archives made by hand, and shows what the runtime wrote. */
export function archives(x) {
  const data = bytes => {
    const at = x.heap.zero(Math.max(bytes.length, 8));
    x.cpu.write(at, bytes);
    return x.send(x.cls('NSData'), 'dataWithBytes:length:', at, bytes.length);
  };
  const read = async bytes => x.send(x.cls('NSKeyedUnarchiver'), 'unarchiveObjectWithData:', await data(bytes));
  const written = async object => {
    const made = await x.send(x.cls('NSKeyedArchiver'), 'archivedDataWithRootObject:', object);
    return parsePlist(x.cpu.read(await x.send(made, 'bytes'), await x.send(made, 'length')).slice());
  };
  /** The archived root with each reference replaced by its entry and each class by its chain. */
  const tree = async object => {
    const { $objects, $top } = await written(object);
    const expand = value => {
      if (value instanceof ArchiveReference) return value.index ? expand($objects[value.index]) : null;
      if (value instanceof Uint8Array) return [...value];
      if (Array.isArray(value)) return value.map(expand);
      if (value === null || typeof value !== 'object') return value;
      const { $class, ...fields } = value;
      const result = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, expand(field)]));
      return $class ? { $class: $objects[$class.index].$classes, ...result } : result;
    };
    return expand($top.root);
  };
  return { data, read, written, tree };
}
