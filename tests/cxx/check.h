// Each program prints what the library did; tests/cxx-libraries.test.mjs compares the text.
#pragma once
#include <cstdio>

#define SHOW(expression) show(#expression, expression)

inline void show(const char* name, long value) { std::printf("%s = %ld\n", name, value); }
inline void show(const char* name, const char* value) { std::printf("%s = \"%s\"\n", name, value); }

void strings();
void wideStrings();
void streams();
void files();
void locales();
void containers();
void exceptions();
void library();
