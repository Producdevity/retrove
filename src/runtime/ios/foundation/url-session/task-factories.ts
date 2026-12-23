import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import { SessionClass, TRANSFER_SIZE_UNKNOWN, type TaskKind } from "./constants";
import type { Sessions } from "./session";

const SESSION = SessionClass.Session;
const FIRST = Argument.First;
type Body = "data" | "file" | "stream" | undefined;
interface Factory {
  readonly selector: string;
  readonly kind: TaskKind;
  /** The first argument is a URL, not a request. */
  readonly url: boolean;
  readonly body: Body;
  readonly handler: boolean;
}
const FORMS: readonly [string, TaskKind, boolean, Body][] = [
  ["dataTaskWithRequest:", SessionClass.Data, false, undefined],
  ["dataTaskWithURL:", SessionClass.Data, true, undefined],
  ["downloadTaskWithRequest:", SessionClass.Download, false, undefined],
  ["downloadTaskWithURL:", SessionClass.Download, true, undefined],
  ["uploadTaskWithRequest:fromData:", SessionClass.Upload, false, "data"],
  ["uploadTaskWithRequest:fromFile:", SessionClass.Upload, false, "file"],
];
const FACTORIES: readonly Factory[] = [
  ...FORMS.flatMap(([selector, kind, url, body]) => [
    { selector, kind, url, body, handler: false },
    { selector: `${selector}completionHandler:`, kind, url, body, handler: true },
  ]),
  // Only a delegate can supply the stream, so there is no form with a completion handler.
  {
    selector: "uploadTaskWithStreamedRequest:",
    kind: SessionClass.Upload,
    url: false,
    body: "stream",
    handler: false,
  },
];
const RESUME = "downloadTaskWithResumeData:";
const raise = (name: string, reason: string): GuestRaise => new GuestRaise(name, reason);

export function installTaskFactories(ctx: FoundationContext, sessions: Sessions): void {
  const { h } = ctx;
  const requestFor = async (url: number): Promise<number> => {
    if (!url) throw raise(ExceptionName.InvalidArgument, "*** -[NSURLSession]: URL is nil");
    const made = await ctx.send(h.classPointer("NSURLRequest"), "requestWithURL:", [url]);
    return typeof made === "number" ? made : 0;
  };
  const size = async (pointer: number, selector: string): Promise<bigint> => {
    const length = pointer ? await ctx.send(pointer, selector) : 0;
    return BigInt(typeof length === "bigint" || typeof length === "number" ? length : 0);
  };
  const fileSize = async (url: number): Promise<bigint> => {
    const data = await ctx.send(h.classPointer("NSData"), "dataWithContentsOfURL:", [url]);
    return size(typeof data === "number" ? data : 0, "length");
  };
  for (const factory of FACTORIES) {
    ctx.method(SESSION, false, factory.selector, async (self, args) => {
      const session = sessions.record(self);
      const request = factory.url ? await requestFor(args(FIRST)) : args(FIRST);
      if (!request)
        throw raise(ExceptionName.InvalidArgument, "*** -[NSURLSession]: request is nil");
      const streamed = factory.body === "stream";
      const body = factory.body && !streamed ? args(Argument.Second) : 0;
      const handler = factory.handler ? args(factory.body ? Argument.Third : Argument.Second) : 0;
      if (session.background && (factory.kind === SessionClass.Data || handler))
        throw raise(
          ExceptionName.Generic,
          handler
            ? "Completion handler blocks are not supported in background sessions. Use a delegate instead."
            : "Data tasks are not supported in background sessions. Use upload or download tasks.",
        );
      let expectedSend = TRANSFER_SIZE_UNKNOWN;
      if (factory.body === "data") expectedSend = await size(body, "length");
      else if (factory.body === "file") expectedSend = await fileSize(body);
      return sessions.makeTask(self, {
        kind: factory.kind,
        ...{ request, handler, body, expectedSend, streamed },
      });
    });
  }
  for (const handler of [false, true]) {
    ctx.method(SESSION, false, handler ? `${RESUME}completionHandler:` : RESUME, (self, args) => {
      const session = sessions.record(self);
      if (!args(FIRST))
        throw raise(ExceptionName.InvalidArgument, "*** -[NSURLSession]: resumeData is nil");
      const block = handler ? args(Argument.Second) : 0;
      if (session.background && handler)
        throw raise(
          ExceptionName.Generic,
          "Completion handler blocks are not supported in background sessions. Use a delegate instead.",
        );
      return sessions.makeTask(self, {
        kind: SessionClass.Download,
        request: 0,
        handler: block,
        body: 0,
        expectedSend: TRANSFER_SIZE_UNKNOWN,
        resume: true,
      });
    });
  }
}
