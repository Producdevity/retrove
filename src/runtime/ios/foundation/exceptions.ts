import { WORD_BYTES } from "../abi/scalars";
import { after, type Eventually } from "../libc/files/eventually";
import type { RaiseException } from "../objc/guest-raise";
import { Argument, type FoundationHost, type HostResult } from "../objc/host";

export { GuestRaise, type RaiseException } from "../objc/guest-raise";

export interface ExceptionHost extends FoundationHost {
  /** Formats a printf-style NSString format with the guest variadic arguments. */
  formatted(format: number, argument: (index: number) => number): Eventually<string>;
  /** objc_exception_throw: unwinds to a guest @catch or reports an uncaught exception. */
  throwException(exception: number): HostResult | Promise<HostResult>;
  read(address: number): number;
  emptyArray(): number;
  cString(pointer: number): string;
  /** The name of an object's class, or of the class itself. */
  className(pointer: number): string;
}
interface ExceptionState {
  name: number;
  reason: number;
  userInfo: number;
}
export const ExceptionName = {
  Generic: "NSGenericException",
  Range: "NSRangeException",
  InvalidArgument: "NSInvalidArgumentException",
  InternalInconsistency: "NSInternalInconsistencyException",
  Malloc: "NSMallocException",
  ObjectInaccessible: "NSObjectInaccessibleException",
  ObjectNotAvailable: "NSObjectNotAvailableException",
  DestinationInvalid: "NSDestinationInvalidException",
  Port: "NSPortTimeoutException",
  InvalidSendPort: "NSInvalidSendPortException",
  InvalidReceivePort: "NSInvalidReceivePortException",
  PortSend: "NSPortSendException",
  PortReceive: "NSPortReceiveException",
  CharacterConversion: "NSCharacterConversionException",
  FileHandleOperation: "NSFileHandleOperationException",
  InvalidArchiveOperation: "NSInvalidArchiveOperationException",
  InvalidUnarchiveOperation: "NSInvalidUnarchiveOperationException",
  UndefinedKey: "NSUnknownKeyException",
  DecimalDivideByZero: "NSDecimalNumberDivideByZeroException",
  DecimalExactness: "NSDecimalNumberExactnessException",
  DecimalOverflow: "NSDecimalNumberOverflowException",
  DecimalUnderflow: "NSDecimalNumberUnderflowException",
} as const;
/** Exported NSString symbols for every exception name. */
export const ExceptionSymbols: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(ExceptionName).map((name) => [
    name === ExceptionName.UndefinedKey ? "_NSUndefinedKeyException" : `_${name}`,
    name,
  ]),
);
export interface ExceptionRaiser {
  send(self: number, selector: string, args: number[]): Promise<HostResult>;
  string(value: string): number;
  classPointer(name: string): number;
}
const CLASS = "NSException";
const FORMAT_OBJECT = "%@";

/** Builds a raiser that goes through +[NSException raise:format:], as guest code would. */
export function exceptionRaiser(host: ExceptionRaiser): RaiseException {
  return (name, reason) =>
    host.send(host.classPointer(CLASS), "raise:format:", [
      host.string(name),
      host.string(FORMAT_OBJECT),
      host.string(reason),
    ]);
}
const HANDLER = "NSAssertionHandler";
/** Argument positions of the file, line and description format in each failure handler. */
const Assertion = {
  Method: { file: 2, line: 3, format: 4 },
  Function: { file: 1, line: 2, format: 3 },
} as const;
const RAISE_VARIADIC_FIRST = 2;

/** NSException and NSAssertionHandler; raising unwinds through the guest's @try/@catch. */
export function installExceptions(host: ExceptionHost): {
  describe(pointer: number): string | undefined;
} {
  const exceptionClass = host.hostClass(CLASS, "NSObject");
  const states = new Map<number, ExceptionState>();
  const retained = (pointer: number) => (pointer ? host.retain(pointer) : 0);
  const initialize = (self: number, name: number, reason: number, userInfo: number) => {
    states.set(self, {
      name: retained(name),
      reason: retained(reason),
      userInfo: retained(userInfo),
    });
    return self;
  };
  const create = (name: string, reason: string) =>
    host.autorelease(
      initialize(host.alloc(exceptionClass), host.string(name), host.string(reason), 0),
    );
  host.method(CLASS, false, "initWithName:reason:userInfo:", (self, args) =>
    initialize(self, args(Argument.First), args(Argument.Second), args(Argument.Third)),
  );
  host.method(CLASS, true, "exceptionWithName:reason:userInfo:", (_self, args) =>
    host.autorelease(
      initialize(
        host.alloc(exceptionClass),
        args(Argument.First),
        args(Argument.Second),
        args(Argument.Third),
      ),
    ),
  );
  const raise = (name: number, format: number, word: (index: number) => number) =>
    after(format ? host.formatted(format, word) : "", (reason) =>
      host.throwException(create(name ? host.text(name) : ExceptionName.Generic, reason)),
    );
  host.method(CLASS, true, "raise:format:", (_self, args) =>
    raise(args(Argument.First), args(Argument.Second), (index) =>
      args(index + RAISE_VARIADIC_FIRST),
    ),
  );
  host.method(CLASS, true, "raise:format:arguments:", (_self, args) =>
    raise(args(Argument.First), args(Argument.Second), (index) =>
      host.read(args(Argument.Third) + index * WORD_BYTES),
    ),
  );
  for (const meta of [false, true])
    host.method("NSObject", meta, "doesNotRecognizeSelector:", (self, args) => {
      const selector = args(Argument.First) ? host.cString(args(Argument.First)) : "(null)";
      const receiver = `${meta ? "+" : "-"}[${host.className(self)} ${selector}]`;
      return host.throwException(
        create(ExceptionName.InvalidArgument, `${receiver}: unrecognized selector`),
      );
    });
  host.method(CLASS, false, "raise", (self) => host.throwException(self));
  host.method(CLASS, false, "name", (self) => states.get(self)?.name ?? 0);
  host.method(CLASS, false, "reason", (self) => states.get(self)?.reason ?? 0);
  host.method(CLASS, false, "userInfo", (self) => states.get(self)?.userInfo ?? 0);
  for (const name of ["callStackSymbols", "callStackReturnAddresses"])
    host.method(CLASS, false, name, () => host.emptyArray());
  const describe = (pointer: number): string | undefined => {
    const state = states.get(pointer);
    if (!state) return undefined;
    const name = state.name ? host.text(state.name) : CLASS;
    return state.reason ? `${name}: ${host.text(state.reason)}` : name;
  };
  host.method(CLASS, false, "description", (self) => host.string(describe(self) ?? CLASS));
  host.method(CLASS, false, "dealloc", async (self) => {
    const state = states.get(self);
    states.delete(self);
    for (const pointer of [state?.name, state?.reason, state?.userInfo])
      if (pointer) await host.release(pointer);
    host.destroy(self);
  });

  installAssertionHandler(host, create);
  return { describe };
}

function installAssertionHandler(
  host: ExceptionHost,
  create: (name: string, reason: string) => number,
): void {
  const handlerClass = host.hostClass(HANDLER, "NSObject");
  let current = 0;
  host.method(HANDLER, true, "currentHandler", () => (current ||= host.alloc(handlerClass)));
  for (const [selector, at] of [
    ["handleFailureInMethod:object:file:lineNumber:description:", Assertion.Method],
    ["handleFailureInFunction:file:lineNumber:description:", Assertion.Function],
  ] as const)
    host.method(HANDLER, false, selector, (_self, args) => {
      const description = args(at.format)
        ? host.formatted(args(at.format), (index) => args(at.format + 1 + index))
        : "Assertion failed";
      const file = args(at.file) ? host.text(args(at.file)) : "?";
      return after(description, (text) =>
        host.throwException(
          create(ExceptionName.InternalInconsistency, `${text} (${file}:${args(at.line)})`),
        ),
      );
    });
}
