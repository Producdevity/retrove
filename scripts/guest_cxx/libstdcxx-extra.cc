// Weak inline functions that iOS's libstdc++.6.dylib exports because GCC emitted them out of
// line. Built without inlining so Clang emits them too; nothing calls these functions.
#include <algorithm>
#include <ios>
#include <istream>
#include <iterator>
#include <locale>
#include <sstream>
#include <string>
#include <bits/boost_concept_check.h>
#include <ext/bitmap_allocator.h>

namespace std {
template bool istreambuf_iterator<char>::equal(const istreambuf_iterator&) const;
template bool istreambuf_iterator<wchar_t>::equal(const istreambuf_iterator&) const;
template istreambuf_iterator<char>::int_type istreambuf_iterator<char>::_M_get() const;
template istreambuf_iterator<wchar_t>::int_type istreambuf_iterator<wchar_t>::_M_get() const;
template void fpos<mbstate_t>::state(mbstate_t);
template const char* search(const char*, const char*, const char*, const char*,
                            bool (*)(const char&, const char&));
template const wchar_t* search(const wchar_t*, const wchar_t*, const wchar_t*, const wchar_t*,
                               bool (*)(const wchar_t&, const wchar_t&));
}

namespace retrove {
using namespace std;
template <typename C> struct Buffer : basic_stringbuf<C> { ~Buffer(); };
template <typename C> Buffer<C>::~Buffer() {}
template struct Buffer<char>;
template struct Buffer<wchar_t>;

template <typename C> struct Blocks {
  typedef typename __gnu_cxx::bitmap_allocator<C>::_Alloc_block* Block;
  static bool fits(__gnu_cxx::__detail::_Ffit_finder<Block>& find, pair<Block, Block> range) {
    return find(range);
  }
};

template struct Blocks<char>;
template struct Blocks<wchar_t>;

template <typename C> void checkIterators() {
  using namespace __gnu_cxx;
  typedef basic_string<C> String;
  __function_requires<_OutputIteratorConcept<ostreambuf_iterator<C>, C> >();
  __function_requires<_RandomAccessIteratorConcept<typename String::iterator> >();
  __function_requires<_RandomAccessIteratorConcept<typename String::const_iterator> >();
}
template void checkIterators<char>();
template void checkIterators<wchar_t>();

__attribute__((used)) char classify(const ctype<char>& type, char* text) {
  type.widen(text, text + 1, text);
  return type.narrow(type.widen(*text), 0);
}
template <typename C> struct Order : basic_string<C> {
  static int of(size_t size) { return basic_string<C>::_S_compare(size, 0); }
};
__attribute__((used)) int order(const string& narrow, const wstring& wide) {
  return Order<char>::of(narrow.size()) + Order<wchar_t>::of(wide.size());
}
}
