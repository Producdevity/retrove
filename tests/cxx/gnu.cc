// What GCC 4.2's library offers beyond C++98.
#include "check.h"
#include <cxxabi.h>
#include <cstdlib>
#include <ext/hash_map>
#include <ext/hash_set>
#include <ext/mt_allocator.h>
#include <ext/pool_allocator.h>
#include <ext/stdio_filebuf.h>
#include <iostream>
#include <list>
#include <sstream>
#include <string>
#include <tr1/functional>
#include <tr1/memory>
#include <vector>

// The inlined members apps contain depend on these sizes and offsets.
typedef int StringSize[sizeof(std::string) == 4 ? 1 : -1];
typedef int StreamSize[sizeof(std::ostream) == 140 ? 1 : -1];
typedef int StringStreamSize[sizeof(std::stringstream) == 188 ? 1 : -1];

struct Traced { ~Traced() { std::puts("destroyed"); } };
static int triple(int n) { return n * 3; }

void library() {
  __gnu_cxx::hash_map<int, int> squares; for (int i = 0; i < 400; ++i) squares[i] = i * i;
  SHOW(squares.size()); SHOW(squares[20]); SHOW(squares.bucket_count());
  __gnu_cxx::hash_set<const char*> names; names.insert("a"); SHOW(names.size());
  { std::tr1::shared_ptr<Traced> first(new Traced), second(first); std::tr1::weak_ptr<Traced> weak(first); first.reset(); SHOW(weak.expired()); second.reset(); SHOW(weak.expired()); }
  std::tr1::function<int(int)> call(triple); SHOW(call(14));
  std::tr1::function<int()> bound = std::tr1::bind(triple, 5); SHOW(bound());
  std::list<int, __gnu_cxx::__pool_alloc<int> > pooled(20, 3); SHOW(pooled.size());
  std::vector<int, __gnu_cxx::__mt_alloc<int> > mt(20, 3); SHOW(mt.back());
  int status = -1; char* name = abi::__cxa_demangle("_ZNSt6vectorIiSaIiEE9push_backERKi", 0, 0, &status); SHOW(status); SHOW(name); std::free(name);
  __gnu_cxx::stdio_filebuf<char> buffer(1, std::ios::out); std::ostream out(&buffer); out << "stdio_filebuf" << std::endl;
}
