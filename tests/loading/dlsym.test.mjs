import {afterEach, expect, test, vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {Cond} from './arm.mjs';
import {guestProgram} from './guest-program.mjs';
import {ipa, macho} from './package.mjs';

afterEach(() => vi.unstubAllGlobals());

const Handle = {Next: -1, Default: -2, Self: -3, MainOnly: -5};
const text = names => Object.fromEntries(names.map(name => [name, {text: name}]));

/** Runs an app that exports a `malloc` of its own; `emit` counts what is right in r6, the exit status. */
async function count(names, emit) {
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}});
  const program = guestProgram({selectors: {}, variables: {...text(names), next: {bytes: 4}}, exports: {_malloc: 'wrapper'}}, out => {
    const {a, call, address, load} = out;
    let labels = 0;
    const when = cond => { const skip = `skip${labels++}`; a.b(skip, cond).addImm(6, 6, 1).label(skip); };
    a.movImm(6, 0);
    emit({...out,
      /** Puts what dlsym finds in r7; the handle is a number, or the path of a library, or null for the app. */
      look: (handle, name) => {
        if (typeof handle === 'number') a.li(0, handle >>> 0);
        else {
          if (handle === null) a.movImm(0, 0); else address(0, handle);
          a.movImm(1, 2); call('_dlopen');
        }
        address(1, name); call('_dlsym'); a.mov(7, 0);
      },
      isWrapper: () => { a.la(1, 'wrapper').cmp(7, 1); when(Cond.NE); },
      isOther: () => { a.la(1, 'wrapper').cmp(7, 1); when(Cond.EQ); },
      found: register => { a.cmpImm(register, 0); when(Cond.EQ); },
    });
    a.mov(0, 6);
    return () => { out.enter('wrapper'); a.mov(8, 0); load(12, 'next'); a.mov(0, 8).blx(12); out.leave(); };
  });
  const {exitStatus} = await runGuest(await openIPA(ipa(macho(program))), {signal: AbortSignal.timeout(60_000)});
  return exitStatus;
}

test('dlsym gives an app its own function, and the one of the system behind it', async () => {
  const library = '/usr/lib/libSystem.B.dylib';
  expect(await count(['malloc', library], ({a, look, isWrapper, isOther, found, store}) => {
    for (const handle of [Handle.Default, Handle.Self, Handle.MainOnly, null]) { look(handle, 'malloc'); isWrapper(); }
    look(library, 'malloc'); found(7); isOther();
    look(Handle.Next, 'malloc'); found(7); isOther();
    // The wrapper calls what is next, as an app that counts its allocations does.
    a.mov(0, 7); store(0, 'next');
    a.movImm(0, 64).bl('wrapper'); found(0);
  })).toBe(9);
}, 60_000);

test('dlsym loads the framework that exports a name and finds its functions and constants', async () => {
  const framework = '/System/Library/Frameworks/AddressBook.framework/AddressBook';
  const names = ['ABAddressBookCreate', 'ABAddressBookRequestAccessWithCompletion', 'kABPersonFirstNameProperty', 'ABNoSuchFunction', framework];
  expect(await count(names, ({a, look, found}) => {
    look(framework, 'ABAddressBookCreate'); found(7);
    a.blx(7); found(0);
    look(Handle.Default, 'ABAddressBookRequestAccessWithCompletion'); found(7);
    look(Handle.Default, 'kABPersonFirstNameProperty'); found(7);
    look(Handle.Default, 'ABNoSuchFunction'); found(7);
  })).toBe(4);
}, 60_000);
