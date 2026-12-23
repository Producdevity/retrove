#include "xml.h"
#include <stdarg.h>

static void onStartElement(void *context, const xmlChar *name, const xmlChar **attributes) {
  printf("%s<%s", (const char *)context, name);
  for (; attributes && *attributes; attributes += 2) printf(" %s=%s", attributes[0], attributes[1]);
  printf(">\n");
}
static void onEndElement(void *context, const xmlChar *name) {
  printf("%s</%s>\n", (const char *)context, name);
}
static void onCharacters(void *context, const xmlChar *text, int length) {
  int count;
  printf("%s\"", (const char *)context);
  for (; length > 0; length -= count + 1, text += count + 1) {
    for (count = 0; count < length && text[count] != '\n';) ++count;
    printf("%.*s%s", count, text, count < length ? "\\n" : "");
  }
  printf("\"\n");
}

/* The way cocos2d-x reads property lists, sprite sheets and tile maps. */
void sax(void) {
  static const char list[] =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
      "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" "
      "\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n"
      "<plist version=\"1.0\">\n<dict><key>frame</key><string>{{2,2},{30,&lt;40}}</string>"
      "<key>caf\xc3\xa9 &#x2603;</key><true/></dict></plist>";
  xmlSAXHandler handler;
  SECTION("sax");
  memset(&handler, 0, sizeof handler);
  handler.initialized = XML_SAX2_MAGIC;
  handler.startElement = onStartElement;
  handler.endElement = onEndElement;
  handler.characters = onCharacters;
  NUMBER(xmlSAXUserParseMemory(&handler, "  ", list, (int)strlen(list)));
  NUMBER(xmlSAXUserParseMemory(&handler, "! ", "<a><b>text</a>", 14));
}

static void startNs(void *context, const xmlChar *local, const xmlChar *prefix, const xmlChar *uri,
                    int namespaces, const xmlChar **declared, int attributes, int defaulted,
                    const xmlChar **values) {
  int index;
  printf("start %s %s %s", local, prefix ? (const char *)prefix : "-", uri ? (const char *)uri : "-");
  for (index = 0; index < namespaces; ++index)
    printf(" xmlns:%s=%s", declared[2 * index] ? (const char *)declared[2 * index] : "",
           declared[2 * index + 1]);
  for (index = 0; index < attributes; ++index, values += 5)
    printf(" %s:%s(%s)=%.*s", values[1] ? (const char *)values[1] : "", values[0],
           values[2] ? (const char *)values[2] : "", (int)(values[4] - values[3]), values[3]);
  printf(" defaulted %d\n", defaulted);
}
static void endNs(void *context, const xmlChar *local, const xmlChar *prefix, const xmlChar *uri) {
  printf("end %s\n", local);
}
static void onCdata(void *context, const xmlChar *text, int length) {
  printf("cdata %.*s\n", length, text);
}
static void onComment(void *context, const xmlChar *text) { printf("comment %s\n", text); }
static void onInstruction(void *context, const xmlChar *target, const xmlChar *data) {
  printf("instruction %s %s\n", target, data);
}
static void onStartDocument(void *context) { printf("start document\n"); }
static void onEndDocument(void *context) { printf("end document\n"); }
static void failed(void *context, const char *format, ...) {
  va_list arguments;
  va_start(arguments, format);
  printf("error: ");
  vprintf(format, arguments);
  va_end(arguments);
}

static int feed(xmlSAXHandler *handler, const char *text, int size) {
  int length = (int)strlen(text), at, code = 0;
  xmlParserCtxtPtr context = xmlCreatePushParserCtxt(handler, "", NULL, 0, "feed.xml");
  for (at = 0; at < length && !code; at += size) {
    printf("chunk at %d\n", at);
    code = xmlParseChunk(context, text + at, length - at < size ? length - at : size, 0);
  }
  if (!code) code = xmlParseChunk(context, NULL, 0, 1);
  printf("well formed %d, line %d\n", context->wellFormed, context->input ? context->input->line : 0);
  xmlFreeParserCtxt(context);
  return code;
}

/* Events come as soon as a chunk completes them, and errors after everything before them. */
void push(void) {
  xmlSAXHandler handler;
  SECTION("push");
  memset(&handler, 0, sizeof handler);
  handler.initialized = XML_SAX2_MAGIC;
  handler.startDocument = onStartDocument;
  handler.endDocument = onEndDocument;
  handler.startElementNs = startNs;
  handler.endElementNs = endNs;
  handler.characters = onCharacters;
  handler.cdataBlock = onCdata;
  handler.comment = onComment;
  handler.processingInstruction = onInstruction;
  handler.error = failed;
  xmlParserCtxtPtr context;
  NUMBER(feed(&handler,
              "<x:ad xmlns:x=\"urn:a\" xmlns='urn:b' x:id=\"caf&#233;\" size='3'>"
              "<!-- c --><?go now?><![CDATA[<raw>]]><empty/></x:ad>",
              24));
  NUMBER(feed(&handler, "<one><two>\n</one>", 9));
  context = xmlCreatePushParserCtxt(&handler, "context ", "<a>", 3, NULL);
  TEXT(context->userData);
  NUMBER(xmlParseChunk(context, "hi</a>", 6, 1));
  xmlFreeParserCtxt(context);
}
