import {Assembler} from './arm.mjs';
import {CODE_OFFSET, PAGE, TEXT} from './program.mjs';

/** Builds generated guest programs that call imports, for `macho()`. */
const CONST_BYTES = 248, INITIALIZER_BYTES = 8, TEXT_PAGES = 8;

/** Offsets of the variables: selector pointers, their names, then `variables`. */
function layoutData(selectors, variables) {
  const offsets = {}, texts = [];
  let at = 4 * Object.keys(selectors).length + 7 & ~7;
  const place = (name, bytes) => { offsets[name] = at; at += bytes + 7 & ~7; };
  for (const [name, text] of Object.entries(selectors)) { place(`selector ${name}`, text.length + 1); texts.push([`selector ${name}`, text]); }
  for (const [name, {text, bytes}] of Object.entries(variables)) {
    place(name, bytes ?? text.length + 1);
    if (text) texts.push([name, text]);
  }
  return {offsets, texts, bytes: at};
}

/** What guest code is emitted through: r4 = variables, r5 = import slots. */
function emitter(a, data, selectors, slots, base) {
  const imports = new Set(), names = Object.keys(selectors);
  const slot = (r, name) => { imports.add(name); a.ldr(r, 5, 4 * [...imports].indexOf(name)); };
  const address = (r, name) => {
    const offset = data.offsets[name];
    if (offset === undefined) throw new Error(`no variable ${name}`);
    a.li(r, base + offset);
  };
  return {
    a, imports, slot, address,
    call: name => { slot(12, name); a.blx(12); },
    load: (r, name) => { address(r, name); a.ldr(r, r); },
    store: (r, name) => { address(12, name); a.str(r, 12); },
    selector: (r, name) => a.ldr(r, 4, 4 * names.indexOf(name)),
    /** Starts and ends a function that uses these helpers and may change r6 to r11. */
    enter: name => a.label(name).push(4, 5, 6, 7, 8, 9, 10, 11, 14).subImm(13, 13, 4).li(4, base).li(5, slots),
    leave: () => a.addImm(13, 13, 4).pop(4, 5, 6, 7, 8, 9, 10, 11, 15),
  };
}

/** Builds the app `emit` writes, which exports the functions of `exports`, labels by symbol: it emits the body of `main` through the helpers and returns what emits the functions after it. */
export function guestProgram({selectors, variables, exports = {}}, emit) {
  const slots = TEXT + TEXT_PAGES * PAGE, base = slots + CONST_BYTES + INITIALIZER_BYTES, layout = layoutData(selectors, variables);
  const a = new Assembler(TEXT + CODE_OFFSET), out = emitter(a, layout, selectors, slots, base);
  out.enter('main');
  Object.keys(selectors).forEach((name, k) => { out.address(0, `selector ${name}`); out.call('_sel_registerName'); a.str(0, 4, 4 * k); });
  const functions = emit(out);
  out.leave();
  functions?.();
  a.label('init').bxLr();
  const code = a.assemble(), imports = [...out.imports];
  if (CODE_OFFSET + code.length > TEXT_PAGES * PAGE) throw new Error('text estimate too small');
  if (4 * imports.length > CONST_BYTES) throw new Error('too many imports');
  const dataPages = Math.ceil((CONST_BYTES + INITIALIZER_BYTES + layout.bytes) / PAGE);
  const data = new Uint8Array(dataPages * PAGE - CONST_BYTES - INITIALIZER_BYTES);
  for (const [name, text] of layout.texts) data.set(new TextEncoder().encode(text + '\0'), layout.offsets[name]);
  return {code, textPages: TEXT_PAGES, dataPages, variables: data, init: a.address('init'), imports, constBytes: CONST_BYTES,
    exports: Object.entries(exports).map(([name, label]) => [name, a.address(label)])};
}
