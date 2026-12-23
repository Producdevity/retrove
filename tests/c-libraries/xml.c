#include "xml.h"
#include <pthread.h>

int main(void) {
  LIBXML_TEST_VERSION
  enterWritableFolder();
  TEXT(xmlParserVersion);
  sax();
  push();
  tree();
  preferences();
  paths();
  html();
  encodings();
  errors();
  files();
  streaming();
  validation();
  threads();
  xmlCleanupParser();
  return 0;
}

static void *quietParse(void *result) {
  xmlDocPtr doc = xmlReadMemory("<a><b></a>", 10, NULL, NULL, XML_PARSE_NOERROR);
  *(int *)result = doc ? 0 : xmlGetLastError()->code;
  return NULL;
}

/* Errors and settings belong to the thread they were made on. */
void threads(void) {
  pthread_t thread;
  int code = 0;
  SECTION("threads");
  xmlResetLastError();
  xmlKeepBlanksDefault(0);
  NUMBER(pthread_create(&thread, NULL, quietParse, &code));
  NUMBER(pthread_join(thread, NULL));
  NUMBER(code);
  NUMBER(xmlGetLastError() == NULL);
  NUMBER(xmlKeepBlanksDefaultValue);
  xmlKeepBlanksDefault(1);
}
