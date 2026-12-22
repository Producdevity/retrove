/** An inline value of a keyed archive, or an object that `KeyedArchive` gives its own entry. */
export class Real { constructor(value) { this.value = value; } }
export const real = value => new Real(value);
class Entry { constructor(cls, fields) { Object.assign(this, {cls, fields}); } }
const object = (cls, fields = {}) => new Entry(cls, fields);
const number = value => object('raw', value), list = values => object('NSArray', {'NS.objects': values});
const escape = text => text.replace(/[<>&]/g, character => `&#${character.charCodeAt(0)};`);

/** The objects macOS puts in the emitter files of Xcode. */
export const mac = {
  object, list, number,
  point: (x, y) => object('NSValue', {'NS.pointval': `{${x}, ${y}}`, 'NS.special': 1}),
  rect: (x, y, width, height) => object('NSValue', {'NS.rectval': `{{${x}, ${y}}, {${width}, ${height}}}`, 'NS.special': 3}),
  dictionary: entries => object('NSMutableDictionary', {'NS.keys': Object.keys(entries), 'NS.objects': Object.values(entries)}),
  color: (text, space = 2, key = 'NSRGB') => object('NSColor', {NSColorSpace: space, [key]: new TextEncoder().encode(`${text}\0`)}),
  sequence: (values, times, fields = {}) => object('SKKeyframeSequence', {_values: list(values), _times: list(times.map(number)), _interpolationMode: 1, _repeatMode: 1, ...fields}),
  texture: (name, fields = {}) => object('SKTexture', {_imgName: name, _filteringMode: 1, _size: '{64, 64}', _pixelSize: '{64, 64}', _textRect: mac.rect(0, 0, 1, 1), _isRotated: false, _isData: false, ...fields}),
};
/** The bytes of an XML keyed archive with `root` as its root object. */
export function keyedArchive(root) {
  const entries = ['<string>$null</string>'], known = new Map();
  const uid = index => `<dict><key>CF$UID</key><integer>${index}</integer></dict>`;
  const plain = value => {
    if (value instanceof Real) return `<real>${value.value}</real>`;
    if (typeof value === 'number') return Number.isInteger(value) ? `<integer>${value}</integer>` : `<real>${value}</real>`;
    if (typeof value === 'boolean') return `<${value}/>`;
    return `<string>${escape(value)}</string>`;
  };
  const add = value => {
    if (value === null) return uid(0);
    if (known.has(value)) return uid(known.get(value));
    const index = entries.push('') - 1;
    known.set(value, index);
    if (typeof value === 'string') entries[index] = plain(value);
    else if (value.cls === 'raw') entries[index] = plain(value.fields);
    else {
      const body = Object.entries(value.fields).map(([key, field]) => `<key>${escape(key)}</key>${inline(field)}`).join('');
      entries[index] = `<dict><key>$class</key>${described(value.cls)}${body}</dict>`;
    }
    return uid(index);
  };
  const described = cls => {
    const key = `class ${cls}`;
    if (!known.has(key)) known.set(key, entries.push(`<dict><key>$classname</key><string>${cls}</string><key>$classes</key><array><string>${cls}</string><string>NSObject</string></array></dict>`) - 1);
    return uid(known.get(key));
  };
  const inline = field => {
    if (field instanceof Uint8Array) return `<data>${btoa(String.fromCharCode(...field))}</data>`;
    if (Array.isArray(field)) return `<array>${field.map(add).join('')}</array>`;
    return typeof field === 'number' || typeof field === 'boolean' || field instanceof Real ? plain(field) : add(field);
  };
  const top = add(root);
  return new TextEncoder().encode(`<?xml version="1.0"?><plist version="1.0"><dict><key>$archiver</key><string>NSKeyedArchiver</string><key>$version</key><integer>100000</integer><key>$top</key><dict><key>root</key>${top}</dict><key>$objects</key><array>${entries.join('')}</array></dict></plist>`);
}
