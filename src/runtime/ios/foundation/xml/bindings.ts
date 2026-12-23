import { xmlEvents } from "./dom";
import type { XMLBackend, XMLHost } from "./host";
import { newXMLRecord, parseXML, recordPosition } from "./session";
import { XMLError, XMLLimit, XML_PARSER_CLASS, XMLParseFailure, type XMLRecord } from "./types";
export function installXMLParser(host: XMLHost, backend: XMLBackend = xmlEvents): void {
  host.hostClass(XML_PARSER_CLASS, "NSObject");
  const records = new Map<number, XMLRecord>();
  const state = (pointer: number): XMLRecord => {
    let value = records.get(pointer);
    if (!value) {
      value = newXMLRecord();
      records.set(pointer, value);
    }
    return value;
  };
  const initialize = async (self: number, bytes: Uint8Array | undefined): Promise<number> => {
    const old = records.get(self);
    if (bytes) records.set(self, { ...newXMLRecord(), bytes });
    else records.delete(self);
    if (old?.error) await host.release(old.error);
    if (bytes) return self;
    host.destroy(self);
    return 0;
  };
  const checked = (length: number): number => {
    if (length > XMLLimit.Bytes)
      throw new XMLParseFailure(XMLError.Internal, "XML input exceeds the byte limit.");
    return length;
  };
  host.method(XML_PARSER_CLASS, false, "initWithData:", (self, args) => {
    const data = args(0);
    const bytes = data && host.readData(data, checked(host.dataLength(data))).slice();
    return initialize(self, bytes || undefined);
  });
  host.method(XML_PARSER_CLASS, false, "initWithContentsOfURL:", async (self, args) => {
    const bytes = await host.contents(args(0));
    checked(bytes?.length ?? 0);
    return initialize(self, bytes);
  });
  host.method(XML_PARSER_CLASS, false, "initWithStream:", async (self, args) => {
    const bytes = args(0) ? await host.streamContents(args(0)) : undefined;
    checked(bytes?.length ?? 0);
    return initialize(self, bytes);
  });
  host.method(XML_PARSER_CLASS, false, "lineNumber", (self) => recordPosition(state(self)).line);
  host.method(
    XML_PARSER_CLASS,
    false,
    "columnNumber",
    (self) => recordPosition(state(self)).column,
  );
  // Only an external entity being resolved has identifiers, and none are.
  for (const selector of ["publicID", "systemID"])
    host.method(XML_PARSER_CLASS, false, selector, () => 0);
  host.method(XML_PARSER_CLASS, false, "setDelegate:", (self, args) => {
    state(self).delegate = args(0);
  });
  host.method(XML_PARSER_CLASS, false, "delegate", (self) => state(self).delegate);
  host.method(XML_PARSER_CLASS, false, "parserError", (self) => state(self).error);
  host.method(XML_PARSER_CLASS, false, "abortParsing", (self) => {
    if (state(self).phase === "parsing") state(self).aborted = true;
  });
  host.method(XML_PARSER_CLASS, false, "parse", (self) =>
    parseXML(host, backend, self, state(self)),
  );
  for (const [getter, setter, field] of [
    ["shouldProcessNamespaces", "setShouldProcessNamespaces:", "namespaces"],
    ["shouldReportNamespacePrefixes", "setShouldReportNamespacePrefixes:", "prefixes"],
    ["shouldResolveExternalEntities", "setShouldResolveExternalEntities:", "externalEntities"],
  ] as const) {
    host.method(XML_PARSER_CLASS, false, getter, (self) => Number(state(self)[field]));
    host.method(XML_PARSER_CLASS, false, setter, (self, args) => {
      state(self)[field] = Boolean(args(0));
    });
  }
  host.method(XML_PARSER_CLASS, false, "dealloc", async (self) => {
    const record = records.get(self);
    records.delete(self);
    if (record?.error) await host.release(record.error);
    host.destroy(self);
  });
}
