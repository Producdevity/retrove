import {Cond} from './arm.mjs';
import {guestProgram} from './guest-program.mjs';

const SELECTORS = {alloc: 'alloc', init: 'init', initWithAPI: 'initWithAPI:', setCurrentContext: 'setCurrentContext:',
  launched: 'application:didFinishLaunchingWithOptions:', show: 'makeKeyAndVisible'};
const DATA = {NSObject: {text: 'NSObject'}, Delegate: {text: 'Delegate'}, UIWindow: {text: 'UIWindow'}, EAGLContext: {text: 'EAGLContext'},
  types: {text: 'c@:@@'}, delegate: {bytes: 4}, context: {bytes: 4}, thread: {bytes: 4},
  mutex: {bytes: 64}, condition: {bytes: 64}};
const GLES2 = 2;

/**
 * An app with an empty key window and a thread that waits all the time. While it launches it runs the main run loop `warm` and then
 * `turns` times with no time to wait, with `_glFlush` before and after the latter; from then on
 * UIKit's event loop turns with nothing to do.
 */
export function idleProgram({warm, turns}) {
  return guestProgram({selectors: SELECTORS, variables: DATA}, out => {
    const {a, call, address, store, load, selector, slot} = out;
    const create = cls => { address(0, cls); call('_objc_getClass'); selector(1, 'alloc'); call('_objc_msgSend'); };
    address(0, 'NSObject'); call('_objc_getClass'); address(1, 'Delegate'); a.movImm(2, 0); call('_objc_allocateClassPair'); store(0, 'delegate');
    selector(1, 'launched'); a.la(2, 'launched'); address(3, 'types'); call('_class_addMethod');
    load(0, 'delegate'); call('_objc_registerClassPair');
    load(0, 'delegate'); call('_NSStringFromClass'); a.mov(3, 0).movImm(0, 0).movImm(1, 0).movImm(2, 0); call('_UIApplicationMain');
    return () => {
      out.enter('launched');
      create('EAGLContext'); selector(1, 'initWithAPI'); a.movImm(2, GLES2); call('_objc_msgSend'); store(0, 'context');
      address(0, 'EAGLContext'); call('_objc_getClass'); selector(1, 'setCurrentContext'); load(2, 'context'); call('_objc_msgSend');
      create('UIWindow'); selector(1, 'init'); call('_objc_msgSend'); selector(1, 'show'); call('_objc_msgSend');
      address(0, 'mutex'); a.movImm(1, 0); call('_pthread_mutex_init');
      address(0, 'condition'); a.movImm(1, 0); call('_pthread_cond_init');
      address(0, 'thread'); a.movImm(1, 0).la(2, 'waiter').movImm(3, 0); call('_pthread_create');
      a.li(8, warm).bl('turns'); call('_glFlush');
      a.li(8, turns).bl('turns'); call('_glFlush');
      a.movImm(0, 1); out.leave();
      out.enter('waiter');
      address(0, 'mutex'); call('_pthread_mutex_lock');
      address(0, 'condition'); address(1, 'mutex'); call('_pthread_cond_wait');
      out.leave();
      a.label('turns').push(6, 14).label('turn');
      slot(0, '_kCFRunLoopDefaultMode'); a.ldr(0, 0).movImm(1, 0).movImm(2, 0).movImm(3, 0); call('_CFRunLoopRunInMode');
      a.subsImm(8, 8, 1).b('turn', Cond.NE).pop(6, 15);
    };
  });
}
