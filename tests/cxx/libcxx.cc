// What libc++ offers beyond C++98.
#include "check.h"
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <forward_list>
#include <functional>
#include <future>
#include <memory>
#include <mutex>
#include <random>
#include <regex>
#include <string>
#include <system_error>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

// The inlined members apps contain depend on these sizes.
#if defined(__arm__)
static_assert(sizeof(std::string) == 12, "string");
static_assert(sizeof(std::mutex) == 44, "mutex");
static_assert(sizeof(std::condition_variable) == 28, "condition_variable");
static_assert(sizeof(std::shared_ptr<int>) == 8, "shared_ptr");
#endif

static void sharing() {
  std::shared_ptr<int> first = std::make_shared<int>(5), second = first; std::weak_ptr<int> weak = first;
  SHOW(first.use_count()); first.reset(); SHOW(*weak.lock()); second.reset(); SHOW(weak.expired());
  try { std::shared_ptr<int> gone(weak); } catch (const std::bad_weak_ptr&) { std::puts("bad_weak_ptr"); }
  std::function<int(int)> twice = [](int n) { return n * 2; }; SHOW(twice(21));
  std::function<void()> none; try { none(); } catch (const std::bad_function_call&) { std::puts("bad_function_call"); }
  std::unordered_map<std::string, int> ages; for (int i = 0; i < 300; ++i) ages[std::to_string(i)] = i;
  SHOW(ages.size()); SHOW(ages.at("77")); try { ages.at("x"); } catch (const std::out_of_range&) { std::puts("unordered_map at: out_of_range"); }
  std::unordered_set<int> set{3, 1, 3}; SHOW(set.size()); std::forward_list<int> list{4, 2, 9}; list.sort(); SHOW(list.front());
}

static void converting() {
  SHOW(std::stoi("42abc")); SHOW(std::stol("-0x1F", nullptr, 16)); SHOW((long)(std::stod("2.5") * 2)); SHOW((long)std::stoull("4000000000") == (long)4000000000ull);
  try { std::stoi("x"); } catch (const std::invalid_argument&) { std::puts("stoi: invalid_argument"); }
  try { std::stoi("99999999999"); } catch (const std::out_of_range&) { std::puts("stoi: out_of_range"); }
  SHOW(std::to_string(1.5).c_str()); SHOW(std::to_string(-12LL).c_str()); SHOW(std::to_wstring(7) == L"7");
}

static void threading() {
  std::mutex mutex; std::condition_variable ready; int turn = 0; long total = 0; std::vector<std::thread> workers;
  for (int id = 0; id < 4; ++id) workers.emplace_back([&, id] {
    std::unique_lock<std::mutex> lock(mutex); ready.wait(lock, [&] { return turn == id; }); total = total * 10 + id + 1; ++turn; ready.notify_all();
  });
  for (std::thread& worker : workers) worker.join();
  SHOW(total); SHOW(workers[0].joinable());
  std::once_flag once; int calls = 0; for (int i = 0; i < 3; ++i) std::call_once(once, [&] { ++calls; }); SHOW(calls);
  std::unique_lock<std::mutex> held(mutex); SHOW(ready.wait_for(held, std::chrono::milliseconds(5)) == std::cv_status::timeout); held.unlock();
  std::timed_mutex timed; timed.lock(); bool got = true; std::thread([&] { got = timed.try_lock_for(std::chrono::milliseconds(5)); }).join(); SHOW(got); timed.unlock();
  std::recursive_mutex recursive; recursive.lock(); SHOW(recursive.try_lock()); recursive.unlock(); recursive.unlock();
  try { held.lock(); held.lock(); } catch (const std::system_error& e) { SHOW(e.code() == std::errc::resource_deadlock_would_occur); }
  std::atomic<long long> wide(1); wide += 5; SHOW((long)wide.load());
}

static void futures() {
  std::future<int> answer = std::async(std::launch::async, [] { return 42; }); SHOW(answer.get());
  std::promise<std::string> promise; std::future<std::string> text = promise.get_future(); std::thread([&] { promise.set_value("from a thread"); }).join(); SHOW(text.get().c_str());
  std::future<void> failed = std::async(std::launch::async, [] { throw std::runtime_error("carried"); }); try { failed.get(); } catch (const std::runtime_error& e) { SHOW(e.what()); }
  try { std::promise<int> twice; twice.set_value(1); twice.set_value(2); } catch (const std::future_error& e) { SHOW(e.code() == std::future_errc::promise_already_satisfied); }
  std::packaged_task<int(int)> task([](int n) { return n + 1; }); std::future<int> result = task.get_future(); task(8); SHOW(result.get());
  std::exception_ptr kept; try { throw std::logic_error("kept"); } catch (...) { kept = std::current_exception(); }
  for (int i = 0; i < 2; ++i) try { std::rethrow_exception(kept); } catch (const std::logic_error& e) { SHOW(e.what()); }
  SHOW(std::current_exception() == nullptr);
}

static void systems() {
  std::error_code code = std::make_error_code(std::errc::no_such_file_or_directory); SHOW(code.value()); SHOW(code.category().name()); SHOW(code.message().c_str());
  SHOW(std::system_category().default_error_condition(17) == std::errc::file_exists);
  auto start = std::chrono::steady_clock::now(); std::this_thread::sleep_for(std::chrono::milliseconds(3)); SHOW(std::chrono::steady_clock::now() - start >= std::chrono::milliseconds(3));
  SHOW(std::chrono::system_clock::to_time_t(std::chrono::system_clock::now()) > 1400000000);
  std::random_device device; unsigned bits = 0; for (int i = 0; i < 8; ++i) bits |= device(); SHOW(bits != 0);
  std::mt19937 engine(5489u); engine.discard(9999); SHOW((long)(engine() % 1000000007u));
  std::smatch match; std::string text = "level-12.map"; SHOW(std::regex_match(text, match, std::regex("([a-z]+)-(\\d+)\\.map"))); SHOW(match[2].str().c_str());
}

void library() { sharing(); converting(); threading(); futures(); systems(); }
