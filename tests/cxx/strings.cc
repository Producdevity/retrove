#include "check.h"
#include <stdexcept>
#include <string>

typedef std::string S;

static void show(const char* name, const S& value) {
  std::printf("%s = \"%s\" (%lu)\n", name, value.c_str(), (unsigned long)value.size());
}

static void editing() {
  S a("hello"), b(5, 'x'), c("abcdef", 3), d(a, 1, 3), e(a.begin() + 1, a.end());
  show("counted", b); show("prefix", c); show("part", d); show("range", e);
  a += ' '; a += "world"; a.append(3, '!').append("0123456789", 2).append(a, 0, 5);
  show("append", a);
  a.insert(5, ","); a.insert(0, 2, '>'); a.insert(a.end(), '<'); a.insert(1, a);
  show("insert", a);
  a.erase(1, 20); a.erase(a.begin()); a.erase(a.end() - 1);
  show("erase", a);
  a.replace(0, 5, "HELLO").replace(a.size() - 2, 2, 3, '-').replace(1, 1, a);
  show("replace", a);
  a.replace(a.begin(), a.begin() + 2, "zz"); show("replace range", a);
  a.assign(b); a.assign("xyz", 2); a.assign(4, 'q'); a.push_back('r'); show("assign", a);
  a.swap(b); show("swap", a); show("swapped", b);
  a.resize(8, '.'); show("grow", a); a.resize(2); show("shrink", a);
  a.clear(); SHOW(a.empty());
  char buffer[4] = {0}; b.copy(buffer, 3, 1); show("copy", S(buffer));
  show("substr", b.substr(2)); show("sum", b + "-" + c + 'z' + S("end"));
}

static void searching() {
  S s("the cat sat on the mat");
  SHOW(s.find("at")); SHOW(s.find("at", 6)); SHOW(s.find('z') == S::npos); SHOW(s.find(S("on")));
  SHOW(s.rfind("the")); SHOW(s.rfind('t', 10)); SHOW(s.find_first_of("xyzm"));
  SHOW(s.find_last_of("aeiou")); SHOW(s.find_first_not_of("the ")); SHOW(s.find_last_not_of("tam"));
  SHOW(s.find("")); SHOW(s.rfind("")); SHOW(s.find("mat", 20) == S::npos);
  SHOW(s.compare("the cat") > 0); SHOW(s.compare(0, 7, "the cat")); SHOW(s.compare(4, 3, S("cot")) < 0);
  SHOW(s < S("tie")); SHOW(s == "the cat"); SHOW(S("a") != S("a"));
  SHOW(S("a").compare("a")); SHOW(s.compare(4, 3, "catalog", 3));
}

// Copies share storage in libstdc++ and never in libc++; neither may be visible.
static void copying() {
  S a("a string long enough for the heap"), b(a), c;
  c = b;
  b[0] = 'A'; c.at(2) = 'S';
  show("a", a); show("b", b); show("c", c);
  const S& view = a;
  SHOW(view[0] == *view.begin()); SHOW(view[view.size()]); SHOW(*a.rbegin());
  a.reserve(200); SHOW(a.capacity() >= 200); show("reserved", a);
  S empty, other; other = empty; other += "x"; SHOW(empty.size()); show("other", other);
  a = a; a.append(a); SHOW(a.size());
}

static void failing() {
  S s("abc");
  try { s.at(3); } catch (const std::out_of_range& e) { std::puts("at: out_of_range"); }
  try { s.substr(4); } catch (const std::out_of_range& e) { std::puts("substr: out_of_range"); }
  try { s.erase(4); } catch (const std::logic_error& e) { std::puts("erase: logic_error"); }
  try { s.insert(9, "x"); } catch (const std::exception& e) { std::puts("insert: exception"); }
  try { s.append(s.max_size(), 'x'); } catch (const std::length_error&) { std::puts("append: length_error"); }
  show("unchanged", s);
}

void strings() { editing(); searching(); copying(); failing(); }

void wideStrings() {
  std::wstring a(L"wide"), b(a);
  a += L" string"; a.insert(4, 1, L'r'); a.replace(0, 1, L"W");
  a.push_back(L'!'); b.append(a, 5, 3);
  SHOW(a.size()); SHOW(a == L"Wider string!"); SHOW(a.find(L"ring")); SHOW(a.rfind(L'r'));
  SHOW(a.compare(L"Wider") > 0); SHOW(b == L"wide st"); SHOW(a.substr(6, 6) == L"string");
  SHOW(a.find_first_of(L"xyzg")); SHOW(a.find_last_not_of(L"!g")); SHOW(a[1] == L'i');
  a.erase(2); a.resize(4, L'z'); SHOW(a == L"Wizz");
  try { a.at(9); } catch (const std::out_of_range&) { std::puts("wide at: out_of_range"); }
}
