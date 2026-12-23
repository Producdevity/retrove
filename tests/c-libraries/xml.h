#pragma once
#include "show.h"
#include <libxml/HTMLparser.h>
#include <libxml/HTMLtree.h>
#include <libxml/parser.h>
#include <libxml/tree.h>
#include <libxml/xmlreader.h>
#include <libxml/xmlwriter.h>
#include <libxml/xpath.h>
#include <libxml/xpathInternals.h>
#include <libxml/xmlschemas.h>
#include <libxml/xmlregexp.h>

#define PARSE(text) xmlReadMemory(text, (int)strlen(text), "test.xml", NULL, XML_PARSE_NOERROR)

void sax(void);
void push(void);
void tree(void);
void preferences(void);
void paths(void);
void html(void);
void encodings(void);
void errors(void);
void files(void);
void streaming(void);
void validation(void);
void threads(void);
