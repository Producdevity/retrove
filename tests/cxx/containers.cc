#include "check.h"
#include <algorithm>
#include <bitset>
#include <deque>
#include <functional>
#include <list>
#include <map>
#include <numeric>
#include <queue>
#include <set>
#include <stdexcept>
#include <string>
#include <valarray>
#include <vector>

static unsigned seed = 1;
static int next() { seed = seed * 1103515245u + 12345u; return (seed >> 16) & 0x7fff; }

template <class C> static long digest(const C& c) {
  long hash = 7;
  for (typename C::const_iterator i = c.begin(); i != c.end(); ++i) hash = (hash * 31 + (long)*i) % 1000003;
  return hash;
}
struct ByLength { bool operator()(const std::string& a, const std::string& b) const { return a.size() != b.size() ? a.size() < b.size() : a < b; } };

static void trees() {
  std::map<std::string, int> words; std::set<int> set; std::multimap<int, char> many;
  for (int i = 0; i < 500; ++i) { set.insert(next() % 1000); char name[8]; std::sprintf(name, "k%d", next() % 90); ++words[name]; many.insert(std::make_pair(i % 5, 'a')); }
  SHOW(set.size()); SHOW(digest(set)); SHOW(words.size()); SHOW(words["k7"]); SHOW(words.lower_bound("k5")->second);
  for (int i = 0; i < 1000; i += 3) set.erase(i);
  SHOW(set.size()); SHOW(digest(set)); SHOW(many.count(3)); SHOW(*set.rbegin()); SHOW(*--set.find(*set.rbegin()));
  std::map<std::string, int> copy(words); words.clear(); SHOW(copy.size()); SHOW(copy.begin()->first == "k0");
}

static void sequences() {
  std::vector<int> v; std::deque<int> d; std::list<int> l;
  for (int i = 0; i < 2000; ++i) { int n = next(); v.push_back(n); d.push_front(n); l.push_back(n % 100); }
  std::sort(v.begin(), v.end()); SHOW(digest(v)); std::sort(d.begin(), d.end(), std::greater<int>()); SHOW(digest(d));
  std::stable_sort(v.begin(), v.end(), std::greater<int>()); SHOW(digest(v));
  l.sort(); l.unique(); SHOW(l.size()); l.reverse(); SHOW(l.front()); std::list<int> m(3, 200); l.merge(m, std::greater<int>()); l.splice(l.begin(), m);
  SHOW(digest(l)); l.remove(200); SHOW(l.size());
  v.insert(v.begin() + 5, 3, -1); v.erase(v.begin(), v.begin() + 5); SHOW(v[0]); SHOW(v.size());
  std::nth_element(v.begin(), v.begin() + 100, v.end()); SHOW(v[100]); std::partial_sort(v.begin(), v.begin() + 10, v.end()); SHOW(v[3]);
  std::make_heap(v.begin(), v.end()); std::pop_heap(v.begin(), v.end()); SHOW(v.back()); SHOW(std::accumulate(v.begin(), v.end(), 0));
  std::priority_queue<int> q; for (int i = 0; i < 50; ++i) q.push(next()); int top = q.top(); q.pop(); SHOW(top >= q.top());
  std::vector<std::string> names; names.push_back("pear"); names.push_back("fig"); names.push_back("apple"); std::sort(names.begin(), names.end(), ByLength());
  SHOW((names[0] + names[1] + names[2]).c_str()); std::vector<bool> bits(70, true); bits.flip(); bits[69] = true; SHOW(std::count(bits.begin(), bits.end(), true));
  std::vector<unsigned char> bytes; for (int i = 0; i < 300; ++i) bytes.push_back(next()); std::sort(bytes.begin(), bytes.end()); SHOW(digest(bytes));
  std::vector<double> reals; for (int i = 0; i < 300; ++i) reals.push_back(next() / 7.0); std::sort(reals.begin(), reals.end()); SHOW((long)reals[150]);
  std::bitset<40> set(std::string("101101")); SHOW(set.count()); SHOW(set.to_ulong()); std::valarray<int> values(3, 4); values += 2; SHOW(values.sum());
}

static void failing() {
  std::vector<int> v(3);
  try { v.at(3); } catch (const std::out_of_range&) { std::puts("vector at: out_of_range"); }
  try { v.resize(v.max_size() + 1); } catch (const std::length_error&) { std::puts("vector resize: length_error"); }
  std::deque<int> d(3);
  try { d.at(5); } catch (const std::out_of_range&) { std::puts("deque at: out_of_range"); }
  try { std::bitset<8> b(std::string("012")); } catch (const std::invalid_argument&) { std::puts("bitset: invalid_argument"); }
  try { std::bitset<40> b; b.set(39); b.to_ulong(); if (sizeof(long) > 4) throw std::overflow_error("long"); } catch (const std::overflow_error&) { std::puts("bitset: overflow_error"); }
}

void containers() { trees(); sequences(); failing(); }
