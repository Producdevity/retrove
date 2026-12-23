/* Each program prints what the library did; tests/c-libraries.test.mjs compares the text. */
#pragma once
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define NUMBER(expression) printf("%s = %ld\n", #expression, (long)(expression))
#define TEXT(expression) show(#expression, (const char *)(expression))
#define SECTION(name) printf("[%s]\n", name)

static inline void show(const char *name, const char *value) {
  printf("%s = %s%s%s\n", name, value ? "\"" : "", value ? value : "NULL", value ? "\"" : "");
}

/* An app may write to its temporary folder, but not to its first working directory. */
static inline void enterWritableFolder(void) {
  const char *folder = getenv("TMPDIR");
  if (folder && chdir(folder)) printf("cannot enter %s\n", folder);
}
