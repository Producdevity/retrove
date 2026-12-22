#include "check.h"
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <sstream>

// Games and their logging layers commonly derive a buffer like this one.
class UpperBuffer : public std::streambuf {
  char space_[8];
  std::string sent_;
  int syncs_;
  void drain() {
    for (char* p = pbase(); p < pptr(); ++p) sent_ += (char)std::toupper(*p);
    setp(space_, space_ + sizeof(space_));
  }
 protected:
  virtual int_type overflow(int_type c) {
    drain();
    if (!traits_type::eq_int_type(c, traits_type::eof())) sputc(traits_type::to_char_type(c));
    return traits_type::not_eof(c);
  }
  virtual int sync() { drain(); ++syncs_; return 0; }
 public:
  UpperBuffer() : syncs_(0) { setp(space_, space_ + sizeof(space_)); }
  const std::string& sent() const { return sent_; }
  int syncs() const { return syncs_; }
};

struct Point { int x, y; };
std::ostream& operator<<(std::ostream& out, const Point& p) { return out << '(' << p.x << ", " << p.y << ')'; }
std::istream& operator>>(std::istream& in, Point& p) {
  char open, comma, close;
  return in >> open >> p.x >> comma >> p.y >> close;
}

static void formatting() {
  std::ostringstream out;
  out << 42 << ' ' << -7L << ' ' << 3000000000UL << ' ' << 1234567890123LL << ' ' << true;
  out << std::boolalpha << ' ' << false << '\n';
  out << std::hex << std::showbase << 255 << ' ' << std::uppercase << 48879 << ' ' << std::oct << 8 << std::dec << '\n';
  out << std::noshowbase << std::setw(8) << 12 << '|' << std::left << std::setw(8) << 12 << '|'
      << std::internal << std::setfill('0') << std::setw(8) << -12 << '|' << std::setfill(' ') << '\n';
  out << 3.14159265358979 << ' ' << std::setprecision(3) << 2.71828 << ' ' << std::fixed << 2.5 << ' '
      << std::scientific << std::nouppercase << 12345.678 << '\n';
  out.unsetf(std::ios::floatfield);
  out << std::setprecision(6) << 1e100 << ' ' << 0.0001f << ' ' << std::showpoint << 1.0 << std::noshowpoint
      << ' ' << std::showpos << 5 << ' ' << 1.5 << std::noshowpos << '\n';
  out << "text" << std::setw(6) << "abc" << 'c' << Point() << '\n';
  std::fputs(out.str().c_str(), stdout);
  out.str(""); out << "reset"; show("str", out.str().c_str());
}

static void parsing() {
  std::istringstream in("12 -5 3.25 word 0x1f 077 true 1e3 (3, -4) rest of line\nnext\n");
  int a, b, hex, octal; double d, e; std::string word, line; bool flag; Point p;
  in >> a >> b >> d >> word >> std::hex >> hex >> std::oct >> octal >> std::boolalpha >> flag >> std::dec >> e >> p;
  std::cout << a << ' ' << b << ' ' << d << ' ' << word << ' ' << hex << ' ' << octal << ' ' << flag << ' ' << e << ' ' << p << std::endl;
  std::getline(in, line); show("line", line.c_str());
  SHOW(in.peek() == 'n'); SHOW(in.get()); in.unget(); in.ignore(2); char rest[8]; in.getline(rest, 8);
  show("rest", rest); SHOW(in.good()); in.get(); SHOW(in.eof()); SHOW(in.fail());
  std::istringstream bad("abc 99999999999 7"); int value = 5;
  bad >> value; SHOW(bad.fail()); bad.clear(); bad >> word >> value; SHOW(bad.fail());
  bad.clear(); bad >> value; SHOW(value);
  std::stringstream both; both << "10 20"; both >> a >> b; SHOW(a + b);
  both.clear(); both.seekg(3); both >> a; SHOW(a); SHOW((long)both.tellp());
  std::istringstream strict("x"); strict.exceptions(std::ios::failbit);
  try { strict.setstate(std::ios::failbit); } catch (const std::ios_base::failure&) { std::puts("ios_base::failure"); }
}

static void subclassed() {
  UpperBuffer buffer;
  std::ostream out(&buffer);
  out << "score: " << 1500 << ", " << 0.5 << std::endl;
  show("sent", buffer.sent().c_str()); SHOW(buffer.syncs());
  std::streambuf* before = std::cout.rdbuf(&buffer);
  std::cout << "redirected" << std::flush;
  std::cout.rdbuf(before);
  show("redirected", buffer.sent().c_str());
  std::ostream none(0); none << 1; SHOW(none.bad());
}

static void standard() {
  std::cout << "cout " << std::setw(4) << 7 << '\n' << std::flush;
  std::cerr << "cerr " << 1.25 << '\n';
  std::clog << "clog" << std::endl;
  std::wcout << L"wcout " << 9 << std::endl;
  std::ostringstream copy; copy << std::cout.tie() << std::cin.tie();
  SHOW(std::cin.tie() == &std::cout);
  std::wostringstream wide; wide << L"w" << std::setw(4) << 12 << 2.5; SHOW(wide.str() == L"w  122.5");
  std::wistringstream words(L"12 ab"); int n; std::wstring w; words >> n >> w; SHOW(n); SHOW(w == L"ab");
}

void streams() { formatting(); parsing(); subclassed(); standard(); }

void files() {
  const char* path = "/tmp/cxx-streams.txt";
  {
    std::ofstream out(path);
    SHOW(out.is_open()); out << "first " << 1 << "\nsecond " << 2.5 << '\n';
    for (int i = 0; i < 3000; ++i) out << i << ' ';
  }
  std::ifstream in(path);
  std::string word, line; double number; long total = 0; int i, count = 0;
  std::getline(in, line); show("first", line.c_str());
  in >> word >> number; SHOW(number == 2.5);
  while (in >> i) { total += i; ++count; }
  SHOW(count); SHOW(total); SHOW(in.eof());
  in.clear(); in.seekg(0, std::ios::end); SHOW((long)in.tellg()); in.seekg(6); in >> i; SHOW(i);
  in.close();
  { std::ofstream more(path, std::ios::app | std::ios::binary); more << "tail"; }
  std::fstream both(path, std::ios::in | std::ios::out | std::ios::binary);
  both.seekp(0); both << "FIRST"; both.seekg(-4, std::ios::end); both >> word; show("tail", word.c_str());
  both.clear(); both.seekg(0); both >> word; show("head", word.c_str()); both.close();
  std::ifstream absent("/tmp/no-such-file"); SHOW(absent.is_open()); SHOW(absent.fail());
  std::ostringstream all; std::ifstream again(path); all << again.rdbuf(); SHOW(all.str().size());
  std::remove(path);
}
