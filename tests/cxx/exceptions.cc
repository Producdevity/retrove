#include "check.h"
#include <exception>
#include <ios>
#include <new>
#include <stdexcept>
#include <string>
#include <typeinfo>

struct Base { virtual ~Base() {} int a; Base() : a(1) {} };
struct Left : virtual Base { int l; Left() : l(2) {} };
struct Right : virtual Base { int r; Right() : r(3) {} };
struct Both : Left, Right { int b; Both() : b(4) {} };
struct Other { virtual ~Other() {} int o; Other() : o(5) {} };
struct Plain : Other, std::runtime_error { Plain() : std::runtime_error("plain") {} virtual ~Plain() throw() {} };
static volatile unsigned long tooMuch = (unsigned long)-1 / 2;
struct Hidden : private Other { Other* self() { return this; } };

static void casting() {
  Both both; Base* base = &both; Left* left = &both; Other* other = new Plain;
  SHOW(dynamic_cast<Both*>(base) == &both); SHOW(dynamic_cast<Right*>(left)->r); SHOW(dynamic_cast<Other*>(base) == 0);
  SHOW(dynamic_cast<void*>(left) == &both); SHOW(dynamic_cast<std::exception*>(other)->what());
  try { dynamic_cast<Other&>(*base); } catch (const std::bad_cast&) { std::puts("bad_cast"); }
  Both* none = 0; try { typeid(*none).name(); } catch (const std::bad_typeid&) { std::puts("bad_typeid"); }
  SHOW(typeid(*base) == typeid(Both)); SHOW(typeid(*base).name()); SHOW(typeid(int).name()); SHOW(typeid(Base).before(typeid(Base)));
  delete other;
}

template <class E, class T> static void thrown(const char* name, const T& value) {
  try { throw value; } catch (const E& e) { std::printf("%s caught: %s\n", name, e.what()); } catch (...) { std::printf("%s missed\n", name); }
}

static void catching() {
  thrown<std::exception>("logic_error", std::logic_error("logic"));
  thrown<std::logic_error>("length_error", std::length_error("length"));
  thrown<std::logic_error>("domain_error", std::domain_error("domain"));
  thrown<std::invalid_argument>("invalid_argument", std::invalid_argument(std::string("argument")));
  thrown<std::runtime_error>("range_error", std::range_error("range"));
  thrown<std::runtime_error>("overflow_error", std::overflow_error("overflow"));
  thrown<std::exception>("underflow_error", std::underflow_error("underflow"));
  thrown<std::runtime_error>("out_of_range", std::out_of_range("index"));
  thrown<std::runtime_error>("Plain", Plain());
  try { throw Both(); } catch (const Base& e) { SHOW(e.a); }
  try { throw new Both; } catch (Base* e) { SHOW(e->a); delete e; }
  try { throw new Plain; } catch (const std::exception* e) { SHOW(e->what()); delete e; }
  try { throw Hidden(); } catch (const Other&) { std::puts("private base"); } catch (...) { std::puts("private base hidden"); }
  try { ::operator new[](tooMuch); std::puts("allocated"); } catch (const std::bad_alloc& e) { std::puts("bad_alloc"); }
  SHOW(::operator new[](tooMuch, std::nothrow) == 0);
}

struct Counted {
  static int live;
  Counted() { ++live; } Counted(const Counted&) { ++live; } ~Counted() { --live; }
};
int Counted::live = 0;
struct Unwinding { ~Unwinding() { SHOW(std::uncaught_exception()); } };

static void nesting() {
  try {
    Counted local; Unwinding unwinding;
    try { throw Counted(); } catch (Counted& c) { SHOW(Counted::live); SHOW(std::uncaught_exception()); throw; }
  } catch (const Counted&) { SHOW(Counted::live); }
  SHOW(Counted::live);
  try { try { throw 1; } catch (int) { throw std::string("second"); } } catch (const std::string& s) { SHOW(s.c_str()); }
  std::runtime_error kept("message kept by a copy"), other("other"); other = kept; SHOW(other.what());
}

static void unexpectedly() { std::puts("unexpected handler"); throw std::runtime_error("translated"); }
static int handled = 0;
static void outOfMemory() { std::puts("new handler"); if (++handled == 2) throw std::bad_alloc(); }
#if __cplusplus < 201703L
static void restricted() throw(std::runtime_error) { throw 1; }
#else
static void restricted() { try { throw 1; } catch (int) { unexpectedly(); } }
#endif

static void handling() {
#if __cplusplus < 201703L
  std::unexpected_handler before = std::set_unexpected(unexpectedly);
#endif
  try { restricted(); } catch (const std::exception& e) { SHOW(e.what()); }
#if __cplusplus < 201703L
  std::set_unexpected(before);
#endif
  std::set_new_handler(outOfMemory);
  try { ::operator new(tooMuch); } catch (const std::bad_alloc&) { SHOW(handled); }
  std::set_new_handler(0);
  try { throw std::ios_base::failure("ios"); } catch (const std::exception&) { std::puts("failure"); }
}

struct Local { Local() { std::puts("local static"); } };
static Local& local() { static Local value; return value; }

void exceptions() { casting(); catching(); nesting(); handling(); local(); SHOW(&local() == &local()); }
