#include "xml.h"

static void walk(const xmlNode *node, int depth) {
  for (; node; node = node->next) {
    const xmlAttr *attribute;
    printf("%*s%d %s", depth * 2, "", node->type, node->name);
    if (node->ns) printf(" {%s}%s", node->ns->href, node->ns->prefix ? (const char *)node->ns->prefix : "");
    for (attribute = node->type == XML_ELEMENT_NODE ? node->properties : NULL; attribute;
         attribute = attribute->next)
      printf(" %s=%s", attribute->name, attribute->children->content);
    if (node->content) printf(" \"%s\"", node->content);
    printf(" line %d\n", node->line);
    walk(node->children, depth + 1);
  }
}
static void dump(xmlDocPtr doc, int format) {
  xmlChar *text;
  int size;
  xmlDocDumpFormatMemory(doc, &text, &size, format);
  printf("%d bytes\n%s", size, text);
  xmlFree(text);
}

/* Reads fields of the library's own structures, and edits as GDataXML and KissXML do. */
void tree(void) {
  xmlDocPtr doc = PARSE("<level n='1' xmlns:g=\"urn:game\">\n <g:spawn x=\"1.5\" kind=\"&amp;\"/>text"
                        "<![CDATA[a<b]]><!--note--></level>");
  xmlNodePtr root = xmlDocGetRootElement(doc), child, copy;
  xmlChar *text;
  xmlNsPtr ns;
  xmlBufferPtr buffer = xmlBufferCreate();
  SECTION("tree");
  walk(doc->children, 0);
  text = xmlNodeGetContent(root);
  TEXT(text);
  xmlFree(text);
  text = xmlGetProp(root->children->next, BAD_CAST "x");
  TEXT(text);
  xmlFree(text);
  TEXT(xmlGetProp(root, BAD_CAST "missing"));
  NUMBER(xmlHasProp(root, BAD_CAST "n") == root->properties);
  ns = xmlSearchNs(doc, root, BAD_CAST "g");
  NUMBER(xmlSearchNsByHref(doc, root, BAD_CAST "urn:game") == ns);
  child = xmlNewChild(root, ns, BAD_CAST "door", BAD_CAST "a &lt; b");
  xmlNewNsProp(child, ns, BAD_CAST "open", BAD_CAST "\"no\"");
  xmlSetProp(child, BAD_CAST "lock", BAD_CAST "1");
  xmlSetProp(child, BAD_CAST "lock", BAD_CAST "2");
  NUMBER(xmlUnsetProp(root, BAD_CAST "n"));
  NUMBER(xmlUnsetProp(root, BAD_CAST "n"));
  copy = xmlCopyNode(child, 1);
  xmlNodeSetName(copy, BAD_CAST "gate");
  xmlNodeSetContent(copy, BAD_CAST "new");
  xmlAddPrevSibling(child, copy);
  xmlUnlinkNode(root->children);
  NUMBER(xmlNodeDump(buffer, doc, root, 0, 0));
  TEXT(xmlBufferContent(buffer));
  xmlBufferFree(buffer);
  dump(doc, 1);
  NUMBER(xmlChildElementCount(root));
  xmlFreeDoc(doc);
}

/* cocos2d-x's CCUserDefault: a small file that is made, changed and read again. */
void preferences(void) {
  const char *path = "UserDefault.xml";
  xmlDocPtr doc = xmlNewDoc(BAD_CAST "1.0");
  xmlNodePtr root = xmlNewNode(NULL, BAD_CAST "userDefaultRoot"), node;
  SECTION("preferences");
  xmlDocSetRootElement(doc, root);
  node = xmlNewNode(NULL, BAD_CAST "score");
  xmlAddChild(node, xmlNewText(BAD_CAST "120"));
  xmlAddChild(root, node);
  NUMBER(xmlSaveFile(path, doc));
  xmlFreeDoc(doc);
  doc = xmlReadFile(path, "utf-8", XML_PARSE_RECOVER);
  node = xmlDocGetRootElement(doc)->xmlChildrenNode;
  NUMBER(!xmlStrcmp(node->name, BAD_CAST "score"));
  xmlNodeSetContent(node, BAD_CAST "340 &amp; more");
  NUMBER(xmlSaveFormatFileEnc(path, doc, "UTF-8", 1));
  xmlFreeDoc(doc);
  doc = xmlParseFile(path);
  TEXT(xmlNodeGetContent(xmlDocGetRootElement(doc)));
  dump(doc, 0);
  xmlFreeDoc(doc);
  NUMBER(remove(path));
}

static void query(xmlXPathContextPtr context, const char *path) {
  xmlXPathObjectPtr found = xmlXPathEvalExpression(BAD_CAST path, context);
  int index;
  printf("%s: ", path);
  if (!found) {
    printf("no result\n");
    return;
  }
  if (found->type == XPATH_NODESET)
    for (index = 0; index < xmlXPathNodeSetGetLength(found->nodesetval); ++index)
      printf("%s ", found->nodesetval->nodeTab[index]->name);
  else if (found->type == XPATH_NUMBER) printf("%g", found->floatval);
  else if (found->type == XPATH_BOOLEAN) printf("%d", found->boolval);
  else printf("%s", found->stringval);
  printf("\n");
  xmlXPathFreeObject(found);
}
static void ignore(void *context, const char *format, ...) {}
void paths(void) {
  static const char *const queries[] = {
      "/shop/item", "//item[@price > 2]/@id", "count(//item)", "sum(//item/@price)",
      "string(//item[last()])", "//u:tag", "//item[contains(., 'ap')]", "boolean(//none)", "1 div 0",
      "-1 div 0", "0 div 0", "round(-2.5)", "string(0.1 + 0.2)", "substring('12345', 1.5, 2.6)",
      "translate('bar','abc','AB')", "normalize-space('  a  b ')", "//item/following-sibling::*", "//["};
  unsigned index;
  xmlDocPtr doc = PARSE("<shop xmlns:t='urn:t'><item id='1' price='1.5'>apple</item>"
                        "<item id='2' price='2.5'>grape</item><t:tag/><item id='3' price='9'>fig</item></shop>");
  xmlXPathContextPtr context = xmlXPathNewContext(doc);
  SECTION("paths");
  xmlSetGenericErrorFunc(NULL, ignore);
  NUMBER(xmlXPathRegisterNs(context, BAD_CAST "u", BAD_CAST "urn:t"));
  for (index = 0; index < sizeof queries / sizeof *queries; ++index) query(context, queries[index]);
  xmlSetGenericErrorFunc(NULL, NULL);
  xmlXPathFreeContext(context);
  xmlFreeDoc(doc);
}

void html(void) {
  static const char page[] = "<title>Hi<body><p>one<p>two &nbsp;&copy; <b><i>x</b></i><img src=a.png>"
                             "<table><tr><td>cell</table><script>if (a<b) {}</script>";
  htmlDocPtr doc = htmlReadMemory(page, (int)strlen(page), NULL, "UTF-8",
                                  HTML_PARSE_NOERROR | HTML_PARSE_NOWARNING);
  xmlChar *text;
  int size;
  SECTION("html");
  walk(xmlDocGetRootElement(doc), 0);
  htmlDocDumpMemory(doc, &text, &size);
  printf("%d bytes\n%s", size, text);
  xmlFree(text);
  xmlFreeDoc(doc);
}
