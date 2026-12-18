import type { GuestArguments } from "./host";
import { parseMethodEncoding } from "./invocation/encoding";
import type { MethodHandles, RuntimeMethodsHost } from "./runtime-methods";

const Arg = { Method: 0, Index: 1, Buffer: 2, Length: 3 } as const;
/** method_getReturnType(method, buffer, length) has no index. */
const Return = { Buffer: 1, Length: 2 } as const;
/** method_invoke(receiver, method, ...) puts the method second. */
const INVOKED_METHOD = 1;
const WORD = 4;
type Imports = Record<string, (args: GuestArguments) => unknown>;
/** method_* calls that describe a method's signature and invoke it. */
export function methodReflectionImports(host: RuntimeMethodsHost, handles: MethodHandles): Imports {
  const signature = (method: number) => {
    if (!handles.entry(method)) return undefined;
    try {
      return parseMethodEncoding(handles.types(method));
    } catch {
      return undefined;
    }
  };
  const encodedArgument = (method: number, index: number): string | undefined =>
    signature(method)?.arguments[index]?.encoding;
  const copyInto = (buffer: number, length: number, text: string | undefined): void => {
    if (!buffer || !length) return;
    const bytes = new TextEncoder().encode(text ?? "").subarray(0, length - 1);
    host.writeBytes(buffer, new Uint8Array(length).fill(0));
    host.writeBytes(buffer, bytes);
  };
  const copy = (text: string | undefined): number =>
    text === undefined ? 0 : host.copyString(text);
  return {
    _method_getNumberOfArguments: (a) => signature(a(Arg.Method))?.arguments.length ?? 0,
    _method_copyReturnType: (a) => copy(signature(a(Arg.Method))?.result.encoding),
    _method_copyArgumentType: (a) => copy(encodedArgument(a(Arg.Method), a(Arg.Index))),
    _method_getReturnType: (a) =>
      copyInto(a(Return.Buffer), a(Return.Length), signature(a(Arg.Method))?.result.encoding),
    _method_getArgumentType: (a) =>
      copyInto(a(Arg.Buffer), a(Arg.Length), encodedArgument(a(Arg.Method), a(Arg.Index))),
    _method_getDescription: (a) => {
      const method = a(Arg.Method);
      if (!handles.entry(method)) return 0;
      host.write(method + WORD, host.permanentString(handles.types(method)));
      return method;
    },
    _method_invoke: (a) => {
      const entry = handles.entry(a(INVOKED_METHOD));
      const imp = handles.imp(a(INVOKED_METHOD));
      if (!entry || !imp) throw new Error("method_invoke called with an unknown method");
      host.setRegister(INVOKED_METHOD, host.selector(entry.name));
      return { jump: imp };
    },
  };
}
