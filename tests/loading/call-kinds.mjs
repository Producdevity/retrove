/** Guest loops that each call one kind of import, for measuring what a host call costs. */
const FLOAT_ONE = 0x3f800000;
export const Gl = {Triangles: 4, Float: 0x1406, UnsignedShort: 0x1403, ArrayBuffer: 0x8892, ElementArrayBuffer: 0x8893,
  Texture2D: 0xde1, Blend: 0xbe2};

/** Variables a loop may use, by name; `text` ones hold a C string and `bytes` ones are zeroed. */
export const DATA = {
  object: {bytes: 4}, guestObject: {bytes: 4}, guestClass: {bytes: 4}, context: {bytes: 4}, queue: {bytes: 4},
  mutex: {bytes: 64}, condition: {bytes: 64}, matrix: {bytes: 64}, scratch: {bytes: 1024}, copy: {bytes: 1024}, word: {bytes: 8},
  text: {text: 'a string of the usual length'}, other: {text: 'a string of the usual length!'}, format: {text: '%d %s'},
  NSObject: {text: 'NSObject'}, GuestClass: {text: 'GuestClass'}, EAGLContext: {text: 'EAGLContext'}, types: {text: 'v@:'},
  queueName: {text: 'calls'}, uniform: {text: 'color'},
};
export const SELECTORS = {alloc: 'alloc', init: 'init', hash: 'hash', isEqual: 'isEqual:', step: 'step',
  initWithAPI: 'initWithAPI:', setCurrentContext: 'setCurrentContext:'};

/** Each loop body gets the assembler and helpers: `call(import)`, `address(r, variable)`, `load(r, variable)`, `selector(r, name)`. */
export const KINDS = {
  'plain call': ({a, call}) => { a.mov(0, 4); call('_sel_getName'); },
  'time': ({call}) => call('_CFAbsoluteTimeGetCurrent'),
  'atomic': ({a, call, address}) => { a.movImm(0, 0).movImm(1, 0); address(2, 'word'); call('_OSAtomicCompareAndSwap32Barrier'); },
  'malloc and free': ({a, call}) => { a.movImm(0, 24); call('_malloc'); call('_free'); },
  'calloc and free': ({a, call}) => { a.movImm(0, 1).movImm(1, 24); call('_calloc'); call('_free'); },
  'strlen': ({call, address}) => { address(0, 'text'); call('_strlen'); },
  'strcasecmp': ({call, address}) => { address(0, 'text'); address(1, 'other'); call('_strcasecmp'); },
  'memmove 256': ({a, call, address}) => { address(0, 'copy'); address(1, 'scratch'); a.li(2, 256); call('_memmove'); },
  'snprintf': ({a, call, address}) => {
    address(12, 'text'); a.subImm(13, 13, 8).str(12, 13, 0);
    address(0, 'copy'); a.movImm(1, 64); address(2, 'format'); a.mov(3, 8); call('_snprintf'); a.addImm(13, 13, 8);
  },
  'mutex trylock and unlock': ({call, address}) => {
    address(0, 'mutex'); call('_pthread_mutex_trylock'); address(0, 'mutex'); call('_pthread_mutex_unlock');
  },
  'cond signal': ({call, address}) => { address(0, 'condition'); call('_pthread_cond_signal'); },
  'dispatch_sync_f': ({a, call, load}) => { load(0, 'queue'); a.movImm(1, 0).la(2, 'leaf'); call('_dispatch_sync_f'); },
  'retain and release': ({call, load}) => { load(0, 'object'); call('_objc_retain'); load(0, 'object'); call('_objc_release'); },
  'autorelease pool': ({call}) => { call('_objc_autoreleasePoolPush'); call('_objc_autoreleasePoolPop'); },
  'message to host class': ({call, load, selector}) => { load(0, 'object'); selector(1, 'hash'); call('_objc_msgSend'); },
  'message with argument': ({a, call, load, selector}) => { load(0, 'object'); selector(1, 'isEqual'); a.mov(2, 0); call('_objc_msgSend'); },
  'message to guest class': ({call, load, selector}) => { load(0, 'guestObject'); selector(1, 'step'); call('_objc_msgSend'); },
  'message to nil': ({a, call, selector}) => { a.movImm(0, 0); selector(1, 'step'); call('_objc_msgSend'); },
  'qsort 2': ({a, call, address}) => { address(0, 'scratch'); a.movImm(1, 2).movImm(2, 4).la(3, 'compare'); call('_qsort'); },
  'glEnable': ({a, call}) => { a.li(0, Gl.Blend); call('_glEnable'); },
  'glUniform4f': ({a, call}) => {
    a.li(1, FLOAT_ONE).subImm(13, 13, 8).str(1, 13, 0).movImm(0, 0).mov(2, 1).mov(3, 1); call('_glUniform4f'); a.addImm(13, 13, 8);
  },
  'glUniform4fv': ({a, call, address}) => { a.movImm(0, 0).movImm(1, 1); address(2, 'matrix'); call('_glUniform4fv'); },
  'glUniformMatrix4fv': ({a, call, address}) => { a.movImm(0, 0).movImm(1, 1).movImm(2, 0); address(3, 'matrix'); call('_glUniformMatrix4fv'); },
  'glVertexAttribPointer': ({a, call}) => {
    a.subImm(13, 13, 8).movImm(1, 32).str(1, 13, 0).movImm(1, 0).str(1, 13, 4).movImm(0, 0).movImm(1, 4).li(2, Gl.Float).movImm(3, 0);
    call('_glVertexAttribPointer'); a.addImm(13, 13, 8);
  },
  'glDrawElements': ({a, call}) => { a.movImm(0, Gl.Triangles).movImm(1, 6).li(2, Gl.UnsignedShort).movImm(3, 0); call('_glDrawElements'); },
  'glBufferSubData 256': ({a, call, address}) => { a.li(0, Gl.ArrayBuffer).movImm(1, 0).li(2, 256); address(3, 'scratch'); call('_glBufferSubData'); },
  /** A run of the main run loop with nothing in its mode, which ends at once. */
  'run loop turn': {count: 0.01, body: ({a, call, slot}) => {
    slot(0, '_kCFRunLoopDefaultMode'); a.ldr(0, 0).movImm(1, 0).movImm(2, 0).movImm(3, 0); call('_CFRunLoopRunInMode');
  }},
};
