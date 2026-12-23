/* Signals between threads: delivery, waits they end, masks, and what a handler can see and change. */
#include <errno.h>
#include <semaphore.h>
#include <setjmp.h>
#include <signal.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

#include "checks.h"

static volatile int handled[NSIG];
static pthread_t handledOn;
static void count(int number) {
  handledOn = pthread_self();
  handled[number]++;
}
static void catches(int number, void (*handler)(int), int flags) {
  struct sigaction action;
  action.sa_handler = handler;
  action.sa_flags = flags;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(number, &action, NULL) == 0);
}
static int blocked(int number) {
  sigset_t mask;
  CHECK(pthread_sigmask(SIG_BLOCK, NULL, &mask) == 0);
  return sigismember(&mask, number);
}
static void block(int how, int number) {
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, number);
  CHECK(pthread_sigmask(how, &set, NULL) == 0);
}

/* A thread in a loop of its own runs the handler, and its registers survive it. */
typedef struct {
  volatile int ready, stop;
  unsigned result;
} Loop;
static void *loop(void *data) {
  Loop *own = data;
  unsigned value = 1, turns = 0;
  own->ready = 1;
  while (!own->stop) value = value * 5 + 1, turns++;
  while (turns--) value = (value - 1) * 0xcccccccdu;
  own->result = value;
  return NULL;
}
static void running(void) {
  Loop state = {0, 0, 0};
  pthread_t thread;
  CHECK(pthread_create(&thread, NULL, loop, &state) == 0);
  awaitFlag(&state.ready);
  for (int k = 1; k <= 20; k++) {
    CHECK(pthread_kill(thread, SIGUSR1) == 0);
    while (handled[SIGUSR1] < k) usleep(200);
    CHECK(pthread_equal(handledOn, thread));
  }
  state.stop = 1;
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(state.result == 1 && handled[SIGUSR1] == 20);
}

/* Boehm's collector on Linux and Mono's thread interruption stop threads this way. */
static sem_t *stopped;
static volatile int resumed;
static void suspendHere(int number) {
  sigset_t all;
  sigfillset(&all);
  sigdelset(&all, SIGUSR2);
  sem_post(stopped);
  while (!resumed) sigsuspend(&all);
  count(number);
}
static void *sleeping(void *data) {
  struct timespec wanted = {30, 0}, left = {0, 0}, first = {0, 1000};
  CHECK(nanosleep(&first, NULL) == 0);
  *(volatile int *)data = 1;
  int status = nanosleep(&wanted, &left);
  CHECK(status == -1 && errno == EINTR);
  CHECK(left.tv_sec >= 25 && left.tv_sec < 30);
  return NULL;
}
static void suspension(void) {
  volatile int ready = 0;
  struct sigaction action;
  pthread_t thread;
  stopped = sem_open("/retrove.stopped", O_CREAT, 0600, 0);
  CHECK(stopped != SEM_FAILED);
  /* The handler blocks the signal that ends it until it waits for it, or it could come too early. */
  action.sa_handler = suspendHere;
  action.sa_flags = SA_RESTART;
  sigemptyset(&action.sa_mask);
  sigaddset(&action.sa_mask, SIGUSR2);
  CHECK(sigaction(SIGINFO, &action, NULL) == 0);
  catches(SIGUSR2, count, SA_RESTART);
  CHECK(pthread_create(&thread, NULL, sleeping, (void *)&ready) == 0);
  awaitFlag(&ready);
  usleep(SETTLE);
  CHECK(pthread_kill(thread, SIGINFO) == 0);
  CHECK(sem_wait(stopped) == 0);
  usleep(2000);
  CHECK(handled[SIGINFO] == 0);
  resumed = 1;
  CHECK(pthread_kill(thread, SIGUSR2) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(handled[SIGINFO] == 1 && handled[SIGUSR2] == 1);
  CHECK(sem_close(stopped) == 0 && sem_unlink("/retrove.stopped") == 0);
}

/* Masks: a thread's own, inherited, kept by sigsetjmp, and waited on by sigwait. */
static void *inherits(void *unused) {
  sigset_t set;
  int number = 0;
  CHECK(blocked(SIGWINCH));
  sigemptyset(&set);
  sigaddset(&set, SIGWINCH);
  CHECK(sigwait(&set, &number) == 0 && number == SIGWINCH);
  return unused;
}
static void masks(void) {
  jmp_buf plain;
  sigjmp_buf with, without;
  volatile int pass = 0;
  pthread_t thread;
  catches(SIGWINCH, count, 0);
  block(SIG_BLOCK, SIGWINCH);
  CHECK(pthread_create(&thread, NULL, inherits, NULL) == 0);
  usleep(1000);
  CHECK(pthread_kill(thread, SIGWINCH) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(handled[SIGWINCH] == 0);
  CHECK(raise(SIGWINCH) == 0 && handled[SIGWINCH] == 0);
  block(SIG_UNBLOCK, SIGWINCH);
  CHECK(handled[SIGWINCH] == 1);

  if (!setjmp(plain)) block(SIG_BLOCK, SIGWINCH), longjmp(plain, 1);
  CHECK(!blocked(SIGWINCH));
  if (!_setjmp(plain)) block(SIG_BLOCK, SIGWINCH), _longjmp(plain, 1);
  CHECK(blocked(SIGWINCH));
  if (!sigsetjmp(with, 1)) block(SIG_UNBLOCK, SIGWINCH), siglongjmp(with, 1);
  CHECK(blocked(SIGWINCH));
  if (!sigsetjmp(without, 0)) block(SIG_UNBLOCK, SIGWINCH), siglongjmp(without, 1);
  CHECK(!blocked(SIGWINCH));
  if (++pass == 1) CHECK(blocked(SIGWINCH) == 0);
}

/* A handler that starts when another returns gets its own number, and the wait below both its result. */
static pthread_mutex_t held = PTHREAD_MUTEX_INITIALIZER;
static volatile int again, wrong, tookLock = -1;
static void twice(int number) {
  if (number != SIGXCPU) wrong++;
  if (!again++) raise(SIGXCPU);
}
static void *locks(void *data) {
  *(volatile int *)data = 1;
  tookLock = pthread_mutex_lock(&held);
  return NULL;
}
static void successive(void) {
  volatile int ready = 0;
  pthread_t thread;
  catches(SIGXCPU, twice, 0);
  CHECK(pthread_mutex_lock(&held) == 0);
  CHECK(pthread_create(&thread, NULL, locks, (void *)&ready) == 0);
  awaitFlag(&ready);
  usleep(2000);
  CHECK(pthread_kill(thread, SIGXCPU) == 0);
  while (again < 2) usleep(200);
  usleep(2000);
  CHECK(tookLock == -1);
  CHECK(pthread_mutex_unlock(&held) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(tookLock == 0 && again == 2 && !wrong);
}

/* Calls that end with EINTR, and one that goes on after the handler. */
static void *interrupts(void *target) {
  usleep(SETTLE);
  CHECK(pthread_kill(*(pthread_t *)target, SIGUSR2) == 0);
  return NULL;
}
static void interrupted(void) {
  pthread_t self = pthread_self(), thread;
  int before = handled[SIGUSR2];
  sem_t *semaphore = sem_open("/retrove.never", O_CREAT, 0600, 0);
  catches(SIGUSR2, count, 0);
  CHECK(pthread_create(&thread, NULL, interrupts, &self) == 0);
  errno = 0;
  CHECK(sem_wait(semaphore) == -1 && errno == EINTR);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(pthread_create(&thread, NULL, interrupts, &self) == 0);
  CHECK(pause() == -1 && errno == EINTR);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(pthread_create(&thread, NULL, interrupts, &self) == 0);
  CHECK(sleep(20) > 10);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(handled[SIGUSR2] == before + 3);
  /* A mutex is no reason to return early. */
  pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
  CHECK(pthread_mutex_lock(&mutex) == 0);
  CHECK(raise(SIGUSR2) == 0 && handled[SIGUSR2] == before + 4);
  CHECK(pthread_mutex_unlock(&mutex) == 0);
  CHECK(sem_close(semaphore) == 0 && sem_unlink("/retrove.never") == 0);
}

void checkSignals(void) {
  catches(SIGUSR1, count, SA_RESTART);
  running();
  suspension();
  masks();
  successive();
  interrupted();
}
