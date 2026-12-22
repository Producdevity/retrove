// An app that replaces what the library calls: operator new, and the handlers that end a run.
#include "check.h"
#include <cstdlib>
#include <exception>
#include <new>
#include <sstream>
#include <string>

static int allocations = 0, releases = 0;
void* operator new(std::size_t size) throw(std::bad_alloc) { ++allocations; return std::malloc(size); }
void operator delete(void* pointer) throw() { ++releases; std::free(pointer); }

static void terminating() { std::puts("terminate handler"); }

int main() {
  {
    // Only library code allocates here: the constructor and the buffer are both out of line.
    std::ostringstream out; out << "a line long enough to need an allocation of its own";
    std::string copy(out.str()); copy.append(200, '.');
    SHOW(copy.size());
  }
  SHOW(allocations > 0); SHOW(allocations == releases);
  std::set_terminate(terminating);
  throw std::string("nobody catches this");
}
