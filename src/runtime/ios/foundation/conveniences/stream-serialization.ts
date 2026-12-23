import { Argument } from "../../objc/host";
import { DataField } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { readStream, writeStream } from "../files/stream-content";

const JSON_CLASS = "NSJSONSerialization";
const PLIST_CLASS = "NSPropertyListSerialization";
const STREAM_READ_ERROR = 3851;
const STREAM_WRITE_ERROR = 3851;
const COCOA_DOMAIN = "NSCocoaErrorDomain";

/** Property lists and JSON read from and written to streams the app has opened. */
export function installStreamSerialization(ctx: FoundationContext): void {
  const { method } = ctx;
  const sent = async (receiver: number, selector: string, args: number[]): Promise<number> => {
    const value = await ctx.send(receiver, selector, args);
    return typeof value === "number" ? value : 0;
  };
  const fail = async (out: number, code: number): Promise<number> => {
    if (out) {
      const error = [ctx.string(COCOA_DOMAIN), code, 0];
      const cls = ctx.h.classPointer("NSError");
      ctx.write(out, await sent(cls, "errorWithDomain:code:userInfo:", error));
    }
    return 0;
  };
  const contents = async (stream: number): Promise<number> => {
    const bytes = await readStream(ctx, stream);
    return bytes ? ctx.h.property(bytes) : 0;
  };
  const write = async (data: number, stream: number, out: number): Promise<number> => {
    if (!data) return 0;
    const bytes = ctx.cpu.read(ctx.read(data + DataField.Bytes), ctx.read(data + DataField.Length));
    return (await writeStream(ctx, stream, bytes)) || fail(out, STREAM_WRITE_ERROR);
  };
  method(JSON_CLASS, true, "JSONObjectWithStream:options:error:", async (cls, args) => {
    const [options, out] = [args(Argument.Second), args(Argument.Third)];
    const data = await contents(args(Argument.First));
    if (!data) return fail(out, STREAM_READ_ERROR);
    return ctx.send(cls, "JSONObjectWithData:options:error:", [data, options, out]);
  });
  method(JSON_CLASS, true, "writeJSONObject:toStream:options:error:", async (cls, args) => {
    const [object, stream, options, out] = [
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
      args(Argument.Fourth),
    ];
    const data = await sent(cls, "dataWithJSONObject:options:error:", [object, options, out]);
    return write(data, stream, out);
  });
  method(PLIST_CLASS, true, "propertyListWithStream:options:format:error:", async (cls, args) => {
    const [options, format, out] = [
      args(Argument.Second),
      args(Argument.Third),
      args(Argument.Fourth),
    ];
    const data = await contents(args(Argument.First));
    if (!data) return fail(out, STREAM_READ_ERROR);
    return ctx.send(cls, "propertyListWithData:options:format:error:", [
      data,
      options,
      format,
      out,
    ]);
  });
  method(
    PLIST_CLASS,
    true,
    "writePropertyList:toStream:format:options:error:",
    async (cls, args) => {
      const [list, stream, format, options, out] = [
        args(Argument.First),
        args(Argument.Second),
        args(Argument.Third),
        args(Argument.Fourth),
        args(Argument.Fifth),
      ];
      const selector = "dataWithPropertyList:format:options:error:";
      return write(await sent(cls, selector, [list, format, options, out]), stream, out);
    },
  );
}
