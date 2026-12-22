#include "xml.h"
#include <stdarg.h>

static void content(const char *name, const char *bytes, int size) {
  xmlDocPtr doc = xmlReadMemory(bytes, size, NULL, NULL, XML_PARSE_NOERROR);
  xmlChar *text = doc ? xmlNodeGetContent(xmlDocGetRootElement(doc)) : NULL;
  printf("%s: ", name);
  if (!text) printf("error %d", xmlGetLastError()->code);
  else
    for (const xmlChar *at = text; *at; ++at) printf("%02x", *at);
  printf("%s%s\n", doc && doc->encoding ? " " : "", doc && doc->encoding ? (const char *)doc->encoding : "");
  if (text) xmlFree(text);
  if (doc) xmlFreeDoc(doc);
}
void encodings(void) {
  static const char latin[] = "<?xml version='1.0' encoding='ISO-8859-1'?><a>caf\xe9</a>";
  static const char windows[] = "<?xml version='1.0' encoding='windows-1252'?><a>\x80\x99</a>";
  static const char japanese[] = "<?xml version='1.0' encoding='Shift_JIS'?><a>\x93\xfa\x96\x7b</a>";
  static const char wide[] = "\xff\xfe<\0a\0>\0\x03\x26<\0/\0a\0>\0";
  static const char broken[] = "<a>\xff</a>";
  static const char unknown[] = "<?xml version='1.0' encoding='x-none'?><a>1</a>";
  xmlDocPtr doc;
  xmlChar *text;
  int size, index;
  SECTION("encodings");
  content("latin", latin, sizeof latin - 1);
  content("windows", windows, sizeof windows - 1);
  content("japanese", japanese, sizeof japanese - 1);
  content("utf-16", wide, sizeof wide - 1);
  content("broken", broken, sizeof broken - 1);
  content("unknown", unknown, sizeof unknown - 1);
  doc = PARSE("<a>caf\xc3\xa9 \xe2\x98\x83</a>");
  xmlDocDumpMemoryEnc(doc, &text, &size, "ISO-8859-1");
  for (index = 0; index < size; ++index) printf(text[index] < 0x80 ? "%c" : "[%02x]", text[index]);
  xmlFree(text);
  xmlFreeDoc(doc);
}

static void report(void *context, const char *format, ...) {
  char line[256];
  va_list arguments;
  va_start(arguments, format);
  vsnprintf(line, sizeof line, format, arguments);
  va_end(arguments);
  printf("(%s)", line);
}
static void structured(void *context, xmlErrorPtr error) {
  printf("domain %d code %d level %d line %d column %d %s", error->domain, error->code, error->level,
         error->line, error->int2, error->message);
}
void errors(void) {
  static const char *const texts[] = {
      "<a>\n<b></a>", "", "<a b=1/>", "<a>&undefined;</a>", "<a/><b/>", "<a x='1' x='2'/>", "<a", "text",
      "<p:a/>", "<a>\x01</a>"};
  unsigned index;
  SECTION("errors");
  xmlSetGenericErrorFunc(NULL, report);
  xmlFreeDoc(xmlParseMemory(texts[0], (int)strlen(texts[0])));
  xmlSetGenericErrorFunc(NULL, NULL);
  xmlSetStructuredErrorFunc(NULL, structured);
  for (index = 0; index < sizeof texts / sizeof *texts; ++index) {
    xmlDocPtr doc = xmlReadMemory(texts[index], (int)strlen(texts[index]), NULL, NULL, 0);
    printf("%s document\n", doc ? "a" : "no");
    if (doc) xmlFreeDoc(doc);
  }
  xmlSetStructuredErrorFunc(NULL, NULL);
}

void files(void) {
  xmlDocPtr doc = PARSE("<list><entry>one</entry><entry>two</entry></list>");
  FILE *file;
  int first;
  SECTION("files");
  xmlSetDocCompressMode(doc, 9);
  NUMBER(xmlSaveFormatFile("list.xml.gz", doc, 0) > 0);
  xmlFreeDoc(doc);
  file = fopen("list.xml.gz", "rb");
  first = fgetc(file);
  NUMBER(first);
  fclose(file);
  doc = xmlReadFile("list.xml.gz", NULL, 0);
  TEXT(xmlNodeGetContent(xmlDocGetRootElement(doc)));
  NUMBER(xmlGetDocCompressMode(doc));
  xmlFreeDoc(doc);
  NUMBER(xmlReadFile("absent.xml", NULL, XML_PARSE_NOERROR | XML_PARSE_NOWARNING) == NULL);
  NUMBER(xmlGetLastError()->code == XML_IO_LOAD_ERROR);
  remove("list.xml.gz");
}

void streaming(void) {
  xmlBufferPtr buffer = xmlBufferCreate();
  xmlTextWriterPtr writer = xmlNewTextWriterMemory(buffer, 0);
  xmlTextReaderPtr reader;
  SECTION("streaming");
  xmlTextWriterSetIndent(writer, 1);
  xmlTextWriterStartDocument(writer, NULL, "UTF-8", NULL);
  xmlTextWriterStartElement(writer, BAD_CAST "save");
  xmlTextWriterWriteFormatAttribute(writer, BAD_CAST "level", "%d-%s", 7, "b");
  xmlTextWriterWriteElement(writer, BAD_CAST "name", BAD_CAST "<Zo\xc3\xab>");
  xmlTextWriterWriteBase64(writer, "\0\1\2\3", 0, 4);
  xmlTextWriterEndDocument(writer);
  xmlFreeTextWriter(writer);
  TEXT(buffer->content);
  reader = xmlReaderForMemory((const char *)buffer->content, (int)buffer->use, NULL, NULL, 0);
  while (xmlTextReaderRead(reader) == 1)
    printf("%d %d %s %s\n", xmlTextReaderDepth(reader), xmlTextReaderNodeType(reader),
           xmlTextReaderConstName(reader),
           xmlTextReaderHasValue(reader) ? (const char *)xmlTextReaderConstValue(reader) : "-");
  xmlFreeTextReader(reader);
  xmlBufferFree(buffer);
}

void validation(void) {
  static const char typed[] = "<!DOCTYPE a [<!ELEMENT a (b)><!ELEMENT b EMPTY><!ATTLIST b c CDATA 'd'>"
                              "<!ENTITY e 'expanded'>]><a><b/></a>";
  static const char schema[] =
      "<xs:schema xmlns:xs='http://www.w3.org/2001/XMLSchema'><xs:element name='n'>"
      "<xs:simpleType><xs:restriction base='xs:integer'><xs:maxInclusive value='10'/>"
      "</xs:restriction></xs:simpleType></xs:element></xs:schema>";
  xmlParserCtxtPtr parser = xmlNewParserCtxt();
  xmlDocPtr doc = xmlCtxtReadMemory(parser, typed, sizeof typed - 1, NULL, NULL,
                                    XML_PARSE_DTDVALID | XML_PARSE_DTDATTR);
  xmlSchemaParserCtxtPtr source = xmlSchemaNewMemParserCtxt(schema, sizeof schema - 1);
  xmlSchemaPtr rules = xmlSchemaParse(source);
  xmlSchemaValidCtxtPtr check = xmlSchemaNewValidCtxt(rules);
  xmlRegexpPtr pattern = xmlRegexpCompile(BAD_CAST "[a-c]+\\d{2}");
  SECTION("validation");
  NUMBER(parser->valid);
  TEXT(xmlGetProp(xmlDocGetRootElement(doc)->children, BAD_CAST "c"));
  TEXT(xmlGetDocEntity(doc, BAD_CAST "e")->content);
  xmlFreeDoc(doc);
  xmlFreeParserCtxt(parser);
  xmlSetGenericErrorFunc(NULL, report);
  doc = PARSE("<n>10</n>");
  NUMBER(xmlSchemaValidateDoc(check, doc));
  xmlFreeDoc(doc);
  doc = PARSE("<n>11</n>");
  NUMBER(xmlSchemaValidateDoc(check, doc) == XML_SCHEMAV_CVC_MAXINCLUSIVE_VALID);
  xmlFreeDoc(doc);
  xmlSetGenericErrorFunc(NULL, NULL);
  xmlSchemaFreeValidCtxt(check);
  xmlSchemaFree(rules);
  xmlSchemaFreeParserCtxt(source);
  NUMBER(xmlRegexpExec(pattern, BAD_CAST "abc12"));
  NUMBER(xmlRegexpExec(pattern, BAD_CAST "abd12"));
  xmlRegFreeRegexp(pattern);
}
