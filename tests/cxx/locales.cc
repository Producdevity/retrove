#include "check.h"
#include <ctime>
#include <iterator>
#include <locale>
#include <sstream>
#include <stdexcept>

struct Grouped : std::numpunct<char> {
  virtual char do_thousands_sep() const { return '.'; }
  virtual char do_decimal_point() const { return ','; }
  virtual std::string do_grouping() const { return "\3"; }
  virtual std::string do_truename() const { return "ja"; }
};

void locales() {
  std::locale classic = std::locale::classic();
  show("name", classic.name().c_str()); show("default", std::locale().name().c_str());
  SHOW(classic == std::locale("C")); SHOW(std::isalpha('x', classic)); SHOW(std::isdigit('x', classic));
  SHOW(std::toupper('q', classic)); SHOW(std::tolower(L'Q', classic));
  try { std::locale missing("xx_YY"); std::puts("made"); } catch (const std::runtime_error&) { std::puts("runtime_error"); }
  std::locale grouped(classic, new Grouped);
  std::ostringstream out; out.imbue(grouped);
  out << 1234567 << ' ' << 1234.5 << ' ' << std::boolalpha << true; show("grouped", out.str().c_str());
  std::istringstream in("1.234.567 2,5"); in.imbue(grouped); long n; double d; in >> n >> d; SHOW(n); SHOW(d == 2.5);
  const std::ctype<char>& ctype = std::use_facet<std::ctype<char> >(classic);
  char text[] = "MiXed"; ctype.toupper(text, text + 5); show("upper", text);
  SHOW(ctype.is(std::ctype_base::punct, '!'));
  const std::collate<char>& collate = std::use_facet<std::collate<char> >(classic);
  const char *a = "apple", *b = "banana"; SHOW(collate.compare(a, a + 5, b, b + 6));
  std::tm when = std::tm(); when.tm_year = 114; when.tm_mon = 2; when.tm_mday = 9; when.tm_hour = 13; when.tm_wday = 0;
  std::ostringstream date;
  const char format[] = "%Y-%m-%d %H:%M %A %B";
  std::use_facet<std::time_put<char> >(classic).put(std::ostreambuf_iterator<char>(date), date, ' ', &when, format, format + sizeof(format) - 1);
  show("date", date.str().c_str());
  SHOW(std::has_facet<std::num_put<char> >(classic));
  const std::codecvt<wchar_t, char, std::mbstate_t>& convert = std::use_facet<std::codecvt<wchar_t, char, std::mbstate_t> >(classic);
  std::mbstate_t state = std::mbstate_t(); const char* from; wchar_t wide[4], *to; const char* source = "abc";
  SHOW(convert.in(state, source, source + 3, from, wide, wide + 4, to) == std::codecvt_base::ok); SHOW(to - wide); SHOW(wide[2] == L'c');
}
