#include "check.h"
#include <cstring>

int main() {
  static const struct { const char* name; void (*run)(); } sections[] = {
    {"strings", strings}, {"wide strings", wideStrings}, {"streams", streams}, {"files", files},
    {"locales", locales}, {"containers", containers}, {"exceptions", exceptions}, {"library", library},
  };
  for (unsigned i = 0; i < sizeof(sections) / sizeof(*sections); ++i) {
    std::printf("[%s]\n", sections[i].name);
    sections[i].run();
  }
  return 0;
}
