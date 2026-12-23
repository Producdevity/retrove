/**
 * Host calls that run guest code, and releases that release further objects, start at once and so
 * nest on the JavaScript stack. Past this many levels the next one starts from a microtask, on an
 * empty stack. A level takes up to 10 KB in JavaScriptCore, and phones have small stacks.
 */
export const STACK_LEVELS = 16;
