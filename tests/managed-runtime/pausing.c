/* Signals, suspension and register accesses on threads that wait in functions the system calls back. */
#include <mach/thread_status.h>
#include <search.h>
#include <semaphore.h>
#include <setjmp.h>
#include <signal.h>
#include <sys/select.h>
#include <time.h>
#include <unistd.h>

#include "checks.h"

#define SEED 0x22220000u
kern_return_t thread_abort(thread_act_t thread);

typedef struct {
  int (*work)(void);
  int result;
} Inside;
static int enters(const void *key, const void *element) {
  Inside *at = (Inside *)key;
  at->result = at->work();
  return 0;
}
/* Runs `work` in a function that a system call calls back. */
static int inside(int (*work)(void)) {
  Inside at = {work, -2};
  size_t count = 1;
  int element = 0;
  CHECK(lfind(&at, &element, &count, sizeof element, enters) == &element);
  return at.result;
}

static semaphore_t gate;
static sem_t *closed;
static pthread_mutex_t locked = PTHREAD_MUTEX_INITIALIZER;
static volatile int ready, handled, returned;
static volatile pthread_t handledOn;

static void count(int number) {
  handledOn = pthread_self();
  handled++;
}
/* A handler that waits in such a function itself, over the one that waits below it. */
static int naps(void) { return usleep(3000); }
static void countSlowly(int number) {
  int before = errno;
  CHECK(inside(naps) == 0);
  errno = before;
  handledOn = pthread_self();
  handled++;
}

static int opens(void) { return semaphore_wait(gate); }
static int twice(void) { return inside(opens); }
static int aborts(void) { return semaphore_wait(gate) == KERN_ABORTED; }
static int abortsTimed(void) {
  mach_timespec_t limit = {30, 0};
  return semaphore_timedwait(gate, limit) == KERN_ABORTED;
}
static int timesOut(void) {
  mach_timespec_t limit = {0, 3000000};
  return semaphore_timedwait(gate, limit) == KERN_OPERATION_TIMED_OUT;
}
static int posixSemaphore(void) { return sem_wait(closed) == -1 && errno == EINTR; }
static int sleeps(void) {
  struct timespec wanted = {30, 0}, left = {0, 0};
  return nanosleep(&wanted, &left) == -1 && errno == EINTR && left.tv_sec >= 25 && left.tv_sec < 30;
}
static int selects(void) {
  struct timeval limit = {30, 0};
  return select(0, NULL, NULL, NULL, &limit) == -1 && errno == EINTR;
}
static int suspends(void) {
  sigset_t none;
  sigemptyset(&none);
  return sigsuspend(&none) == -1 && errno == EINTR;
}
static int locks(void) { return pthread_mutex_lock(&locked) || pthread_mutex_unlock(&locked); }

static void *runs(void *work) {
  ready = 1;
  int result = inside((int (*)(void))work);
  returned = 1;
  return (void *)result;
}
static pthread_t start(int (*work)(void)) {
  pthread_t thread;
  ready = returned = 0;
  CHECK(pthread_create(&thread, NULL, runs, (void *)work) == 0);
  awaitFlag(&ready);
  usleep(3000);
  return thread;
}
static int join(pthread_t thread) {
  void *result = (void *)-3;
  CHECK(pthread_join(thread, &result) == 0);
  return (int)result;
}
static void awaitCount(int value) {
  for (int tries = 0; tries < 10000 && handled < value; tries++) usleep(200);
  CHECK(handled == value);
}
static void catches(void (*handler)(int)) {
  struct sigaction action;
  action.sa_handler = handler;
  action.sa_flags = 0;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(SIGUSR1, &action, NULL) == 0);
}

/* The main thread goes on, and can end the wait. */
static void others(void) {
  pthread_t thread = start(opens);
  CHECK(!returned && semaphore_signal(gate) == 0 && join(thread) == 0);
  thread = start(twice);
  CHECK(!returned && semaphore_signal(gate) == 0 && join(thread) == 0);
  CHECK(join(start(timesOut)) == 1);
}

/* A handler runs on the waiting thread; the wait then ends, or goes on if it is of that kind. */
static void signals(void (*handler)(int)) {
  static int (*const ends[])(void) = {aborts, abortsTimed, posixSemaphore, sleeps, selects, suspends};
  catches(handler);
  for (int n = 0; n < sizeof ends / sizeof *ends; n++) {
    int before = handled;
    pthread_t thread = start(ends[n]);
    CHECK(pthread_kill(thread, SIGUSR1) == 0);
    int result = join(thread);
    if (result != 1) printf("wait %d: ", n);
    CHECK(result == 1 && handled == before + 1 && pthread_equal(handledOn, thread));
  }
  int before = handled;
  CHECK(pthread_mutex_lock(&locked) == 0);
  pthread_t thread = start(locks);
  for (int k = 1; k <= 3; k++) {
    CHECK(pthread_kill(thread, SIGUSR1) == 0);
    awaitCount(before + k);
    CHECK(pthread_equal(handledOn, thread));
  }
  usleep(3000);
  CHECK(!returned);
  CHECK(pthread_mutex_unlock(&locked) == 0 && join(thread) == 0);
}

/* The handler leaves the system call and the function it called back. */
static sigjmp_buf out;
static void leaves(int number) { siglongjmp(out, 7); }
static void *jumps(void *work) {
  volatile int rounds = 0;
  sigset_t mask;
  int result = sigsetjmp(out, 1);
  CHECK(result == (rounds ? 7 : 0));
  CHECK(pthread_sigmask(SIG_BLOCK, NULL, &mask) == 0 && !sigismember(&mask, SIGUSR1));
  if (rounds++ < 3) {
    ready = rounds;
    inside((int (*)(void))work);
    CHECK(!"the wait returned");
  }
  CHECK(inside(naps) == 0);
  return (void *)rounds;
}
static void jumping(int (*work)(void)) {
  pthread_t thread;
  catches(leaves);
  ready = 0;
  CHECK(pthread_create(&thread, NULL, jumps, (void *)work) == 0);
  for (int round = 1; round <= 3; round++) {
    while (ready < round) usleep(200);
    usleep(3000);
    CHECK(pthread_kill(thread, SIGUSR1) == 0);
  }
  CHECK(join(thread) == 4);
}

/* Holds SEED + n in r4 to r11 while it waits; the sum of what is there afterwards. */
__attribute__((naked, noinline, target("arm"))) static unsigned holds(int (*wait)(semaphore_t), semaphore_t on) {
  __asm__("push {r4-r11, lr}\n sub sp, sp, #4\n mov r12, r0\n mov r0, r1\n"
          "movw r4, #4\n movt r4, #0x2222\n add r5, r4, #1\n add r6, r4, #2\n add r7, r4, #3\n"
          "add r8, r4, #4\n add r9, r4, #5\n add r10, r4, #6\n add r11, r4, #7\n blx r12\n"
          "add r0, r4, r5\n add r0, r0, r6\n add r0, r0, r7\n add r0, r0, r8\n add r0, r0, r9\n"
          "add r0, r0, r10\n add r0, r0, r11\n add sp, sp, #4\n pop {r4-r11, pc}\n");
}
static int holding(void) { return holds(semaphore_wait, gate) - 8 * SEED; }
static kern_return_t stateOf(thread_act_t port, arm_thread_state_t *state) {
  mach_msg_type_number_t size = ARM_THREAD_STATE_COUNT;
  return thread_get_state(port, ARM_THREAD_STATE, (thread_state_t)state, &size);
}
static kern_return_t setState(thread_act_t port, arm_thread_state_t *state) {
  return thread_set_state(port, ARM_THREAD_STATE, (thread_state_t)state, ARM_THREAD_STATE_COUNT);
}
static void suspension(void) {
  arm_thread_state_t state, again;
  pthread_t thread = start(holding);
  thread_act_t port = pthread_mach_thread_np(thread);
  char *top = pthread_get_stackaddr_np(thread);
  for (int round = 0; round < 3; round++) {
    CHECK(thread_suspend(port) == 0 && stateOf(port, &state) == 0);
    for (int n = 4; n < 12; n++) CHECK(state.__r[n] == SEED + n + round * (n == 9));
    CHECK(state.__sp < (unsigned)top && state.__sp >= (unsigned)top - pthread_get_stacksize_np(thread));
    state.__r[9]++;
    CHECK(setState(port, &state) == 0 && stateOf(port, &again) == 0 && !memcmp(&state, &again, sizeof state));
    /* What it waits for comes, and it stays where it is. */
    if (round == 2) CHECK(semaphore_signal(gate) == 0);
    usleep(3000);
    CHECK(!returned && thread_resume(port) == 0);
    usleep(1000);
  }
  CHECK(join(thread) == 60 + 3);
}

/* As a debugger or Mono does: the wait ends, and the thread goes on in another function. */
static volatile int landed;
static int landing(int value) {
  landed = value;
  CHECK(inside(naps) == 0);
  return 5;
}
static void redirecting(void) {
  arm_thread_state_t state;
  pthread_t thread = start(opens);
  thread_act_t port = pthread_mach_thread_np(thread);
  CHECK(thread_suspend(port) == 0 && thread_abort(port) == 0 && stateOf(port, &state) == 0);
  state.__lr = state.__pc | (state.__cpsr & 0x20 ? 1 : 0);
  state.__pc = (unsigned)landing;
  state.__r[0] = 42;
  CHECK(setState(port, &state) == 0);
  CHECK(thread_resume(port) == 0);
  CHECK(join(thread) == 5 && landed == 42);
}

/* A handler for a suspended thread waits until that is resumed. */
static void both(void) {
  int before = handled;
  catches(count);
  pthread_t thread = start(sleeps);
  thread_act_t port = pthread_mach_thread_np(thread);
  CHECK(thread_suspend(port) == 0 && pthread_kill(thread, SIGUSR1) == 0);
  usleep(3000);
  CHECK(handled == before && !returned);
  CHECK(thread_resume(port) == 0 && join(thread) == 1 && handled == before + 1);
}

/* One thread stops another in the middle of code that calls nothing; the main one lets it go on. */
static volatile unsigned turns;
static volatile int enough, stops;
static int counts(void) {
  while (!enough) turns++;
  return 6;
}
static void *stop(void *thread) {
  while (!turns) usleep(200);
  stops = thread_suspend(pthread_mach_thread_np(*(pthread_t *)thread)) == 0 ? 1 : -1;
  return NULL;
}
static void computing(void) {
  pthread_t thread, stopper;
  CHECK(pthread_create(&thread, NULL, runs, (void *)counts) == 0);
  CHECK(pthread_create(&stopper, NULL, stop, &thread) == 0);
  awaitFlag(&stops);
  unsigned before = turns;
  usleep(5000);
  CHECK(stops == 1 && turns == before);
  enough = 1;
  CHECK(thread_resume(pthread_mach_thread_np(thread)) == 0);
  CHECK(join(thread) == 6 && pthread_join(stopper, NULL) == 0);
}

void checkPausing(void) {
  CHECK(semaphore_create(mach_task_self(), &gate, SYNC_POLICY_FIFO, 0) == 0);
  closed = sem_open("/retrove.closed", O_CREAT, 0600, 0);
  others();
  signals(count);
  signals(countSlowly);
  jumping(opens);
  CHECK(pthread_mutex_lock(&locked) == 0);
  jumping(locks);
  CHECK(pthread_mutex_unlock(&locked) == 0);
  suspension();
  redirecting();
  both();
  computing();
  CHECK(sem_close(closed) == 0 && sem_unlink("/retrove.closed") == 0);
  CHECK(semaphore_destroy(mach_task_self(), gate) == 0);
  signal(SIGUSR1, SIG_DFL);
}
