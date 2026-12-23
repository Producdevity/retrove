/* Clocks, interval timers and the calls by which threads give the processor away. */
#include <mach/clock.h>
#include <mach/mach_time.h>
#include <mach/thread_switch.h>
#include <signal.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

#include "checks.h"

extern int pthread_create_suspended_np(pthread_t *, const pthread_attr_t *, void *(*)(void *), void *);

static double now(void) {
  mach_timebase_info_data_t base;
  mach_timebase_info(&base);
  return (double)mach_absolute_time() * base.numer / base.denom / 1e9;
}

/* How iOS programs got clock_gettime before iOS 10. */
static void clocks(void) {
  clock_serv_t clock;
  mach_timespec_t reading;
  time_t wall = time(NULL);
  CHECK(host_get_clock_service(mach_host_self(), SYSTEM_CLOCK, &clock) == 0);
  double before = now();
  CHECK(clock_get_time(clock, &reading) == 0);
  double at = reading.tv_sec + reading.tv_nsec / 1e9;
  CHECK(at >= before - 1e-6 && at <= now() + 1e-6);
  CHECK(mach_port_deallocate(mach_task_self(), clock) == 0);
  CHECK(host_get_clock_service(mach_host_self(), CALENDAR_CLOCK, &clock) == 0);
  CHECK(clock_get_time(clock, &reading) == 0);
  CHECK(reading.tv_sec >= wall && reading.tv_sec <= wall + 5);
  CHECK(mach_port_deallocate(mach_task_self(), clock) == 0);
  CHECK(host_get_clock_service(mach_host_self(), 9, &clock) == KERN_INVALID_ARGUMENT);
}

static volatile int rang;
static void ring(int number) { rang++; }
static void timers(void) {
  struct itimerval timer = {{0, 5000}, {0, 5000}}, left, off = {{0, 0}, {0, 0}};
  signal(SIGALRM, ring);
  double start = now();
  CHECK(setitimer(ITIMER_REAL, &timer, NULL) == 0);
  /* The handler runs in the middle of code that calls nothing. */
  while (rang < 3) {}
  CHECK(now() - start >= 0.014);
  CHECK(getitimer(ITIMER_REAL, &left) == 0);
  CHECK(left.it_interval.tv_usec == 5000 && left.it_value.tv_usec <= 5000);
  CHECK(setitimer(ITIMER_REAL, &off, &left) == 0 && left.it_interval.tv_usec == 5000);
  CHECK(getitimer(ITIMER_REAL, &left) == 0 && left.it_value.tv_usec == 0);
  usleep(12000);
  int after = rang;
  usleep(12000);
  CHECK(rang == after);
  /* It ends a wait. */
  sigset_t set, none;
  sigemptyset(&none);
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  CHECK(sigprocmask(SIG_BLOCK, &set, NULL) == 0);
  CHECK(ualarm(4000, 0) == 0);
  FAILS(sigsuspend(&none), EINTR);
  CHECK(rang == after + 1);
  CHECK(sigprocmask(SIG_UNBLOCK, &set, NULL) == 0);
  CHECK(alarm(50) == 0);
  CHECK(alarm(0) == 50);
  timer.it_value.tv_usec = 1000000;
  FAILS(setitimer(ITIMER_REAL, &timer, NULL), EINVAL);
  FAILS(setitimer(7, &timer, NULL), EINVAL);
  signal(SIGALRM, SIG_DFL);
}

/* A timer's signal goes to a thread that waits when the main one blocks it, and to sigwait when all do. */
typedef struct {
  volatile int waits, done;
  int (*wait)(void);
} Taker;
static semaphore_t never;
static pthread_t rangOn;
static void ringHere(int number) {
  rangOn = pthread_self();
  rang++;
}
static int inSemaphore(void) { return semaphore_wait(never) == KERN_ABORTED; }
static int inSuspend(void) {
  sigset_t none;
  sigemptyset(&none);
  return sigsuspend(&none) == -1 && errno == EINTR;
}
static int inLoop(void) {
  for (int before = rang; rang == before;) {}
  return 1;
}
static int inWait(void) {
  sigset_t set;
  int number = 0;
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  return pthread_sigmask(SIG_BLOCK, &set, NULL) == 0 && sigwait(&set, &number) == 0 && number == SIGALRM;
}
static void *take(void *data) {
  Taker *own = data;
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  if (own->wait != inWait) CHECK(pthread_sigmask(SIG_UNBLOCK, &set, NULL) == 0);
  own->waits = 1;
  CHECK(own->wait());
  own->done = 1;
  return NULL;
}
static void otherThreads(void) {
  int (*const waits[])(void) = {inSemaphore, inSuspend, inLoop, inWait};
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  CHECK(sigprocmask(SIG_BLOCK, &set, NULL) == 0);
  CHECK(semaphore_create(mach_task_self(), &never, SYNC_POLICY_FIFO, 0) == 0);
  for (int k = 0; k < 4; k++) {
    Taker taker = {0, 0, waits[k]};
    pthread_t thread;
    int before = rang, handled = waits[k] != inWait;
    signal(SIGALRM, handled ? ringHere : SIG_DFL);
    CHECK(pthread_create(&thread, NULL, take, &taker) == 0);
    awaitFlag(&taker.waits);
    usleep(SETTLE);
    /* A signal that comes before the thread waits, on a busy computer, does not end the wait: send another. */
    for (double start = now(); !taker.done && now() - start < 5;) {
      ualarm(2000, 0);
      for (double sent = now(); !taker.done && now() - sent < 0.5;) usleep(1000);
    }
    CHECK(taker.done);
    if (!taker.done) return;
    CHECK(pthread_join(thread, NULL) == 0);
    CHECK(handled ? rang > before : rang == before);
    CHECK((!handled || pthread_equal(rangOn, thread)));
  }
  CHECK(semaphore_destroy(mach_task_self(), never) == 0);
  CHECK(sigprocmask(SIG_UNBLOCK, &set, NULL) == 0);
}

static volatile int started;
static void *start(void *data) {
  started = 1;
  return data;
}
static void threads(void) {
  pthread_t thread;
  void *result = NULL;
  CHECK(pthread_create_suspended_np(&thread, NULL, start, &started) == 0);
  usleep(8000);
  CHECK(!started);
  CHECK(thread_resume(pthread_mach_thread_np(thread)) == 0);
  CHECK(pthread_join(thread, &result) == 0 && started && result == &started);
  pthread_yield_np();
  double before = now();
  CHECK(thread_switch(MACH_PORT_NULL, SWITCH_OPTION_WAIT, 6) == 0 && now() - before >= 0.005);
  CHECK(thread_switch(MACH_PORT_NULL, SWITCH_OPTION_NONE, 0) == 0);
  CHECK(thread_switch(MACH_PORT_NULL, 77, 0) == KERN_INVALID_ARGUMENT);
}

static void relativeWaits(void) {
  pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
  pthread_cond_t condition = PTHREAD_COND_INITIALIZER;
  struct timespec wait = {0, 8000000}, wrong = {0, 1000000000};
  CHECK(pthread_mutex_lock(&mutex) == 0);
  double before = now();
  CHECK(pthread_cond_timedwait_relative_np(&condition, &mutex, &wait) == ETIMEDOUT);
  CHECK(now() - before >= 0.006);
  CHECK(pthread_cond_timedwait_relative_np(&condition, &mutex, &wrong) == EINVAL);
  CHECK(pthread_mutex_unlock(&mutex) == 0);
}

void checkTiming(void) {
  clocks();
  timers();
  otherThreads();
  threads();
  relativeWaits();
}
