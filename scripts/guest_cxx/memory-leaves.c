// String and memory searches the libraries call most, compiled into each one: a call that stays in
// guest code costs far less than one that crosses to the host. Copies already stay in guest code.
typedef __SIZE_TYPE__ size_t;
typedef __WCHAR_TYPE__ wchar_t;

size_t strlen(const char *text) {
  const char *end = text;
  while (*end) ++end;
  return end - text;
}

int memcmp(const void *left, const void *right, size_t count) {
  const unsigned char *a = left, *b = right;
  if (!(((size_t)a | (size_t)b) & 3))
    for (; count >= 4 && *(const unsigned *)a == *(const unsigned *)b; count -= 4) a += 4, b += 4;
  for (; count; --count, ++a, ++b)
    if (*a != *b) return *a - *b;
  return 0;
}

void *memchr(const void *start, int wanted, size_t count) {
  for (const unsigned char *at = start; count; --count, ++at)
    if (*at == (unsigned char)wanted) return (void *)at;
  return 0;
}

size_t wcslen(const wchar_t *text) {
  const wchar_t *end = text;
  while (*end) ++end;
  return end - text;
}

int wmemcmp(const wchar_t *left, const wchar_t *right, size_t count) {
  for (; count; --count, ++left, ++right)
    if (*left != *right) return *left < *right ? -1 : 1;
  return 0;
}

wchar_t *wmemchr(const wchar_t *start, wchar_t wanted, size_t count) {
  for (; count; --count, ++start)
    if (*start == wanted) return (wchar_t *)start;
  return 0;
}
