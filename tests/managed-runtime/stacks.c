/* Handlers on an alternate stack that call back into the program through a system function, and jumps out of them. */
#include <pthread.h>
#include <setjmp.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>

#include "checks.h"

#define STACK_BYTES 65536

static char fixed[STACK_BYTES];
static sigjmp_buf outside, inside;
static volatile int compared, onced;
static pthread_once_t once;

static int ascending(const void *a, const void *b) {
  compared++;
  return *(const int *)a - *(const int *)b;
}
static int leaving(const void *a, const void *b) {
  compared++;
  siglongjmp(outside, 1);
}
static int returning(const void *a, const void *b) {
  compared++;
  siglongjmp(inside, 1);
}
static void onlyOnce(void) { onced++; }

static void sort(int (*compare)(const void *, const void *)) {
  int numbers[] = {3, 1, 2};
  compared = 0;
  qsort(numbers, 3, sizeof *numbers, compare);
  CHECK(numbers[0] == 1 && numbers[1] == 2 && numbers[2] == 3 && compared >= 2);
}
static void callsBack(int number) {
  sort(ascending);
  pthread_once(&once, onlyOnce);
}
static void leaves(int number) {
  sort(leaving);
  CHECK(!"the comparison returned");
}
/* The jump ends inside the handler, which goes on. */
static void staysInside(int number) {
  volatile int passes = 0;
  if (!sigsetjmp(inside, 0)) {
    sort(returning);
    CHECK(!"the comparison returned");
  }
  CHECK(++passes == 1 && compared == 1);
  sort(ascending);
}
static int raisesInside(const void *a, const void *b) {
  if (!compared++) CHECK(raise(SIGUSR1) == 0);
  return *(const int *)a - *(const int *)b;
}

static void catches(void (*handler)(int), int flags) {
  struct sigaction action;
  action.sa_handler = handler;
  action.sa_flags = flags;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(SIGUSR1, &action, NULL) == 0);
}
static void jumpOut(void) {
  volatile int passes = 0, jumped = 0;
  compared = 0;
  if (!sigsetjmp(outside, 1)) {
    raise(SIGUSR1);
    CHECK(!"the handler returned");
  } else {
    jumped = 1;
  }
  CHECK(++passes == 1 && jumped && compared == 1);
}
static void on(char *memory, int flags) {
  stack_t stack = {memory, STACK_BYTES, 0}, off = {NULL, 0, SS_DISABLE};
  if (memory) CHECK(sigaltstack(&stack, NULL) == 0);
  once = (pthread_once_t)PTHREAD_ONCE_INIT;
  onced = 0;
  catches(callsBack, flags);
  for (int k = 0; k < 3; k++) CHECK(raise(SIGUSR1) == 0);
  CHECK(onced == 1);
  /* The handler starts from a callback itself. */
  int numbers[] = {3, 1, 2};
  compared = 0;
  qsort(numbers, 3, sizeof *numbers, raisesInside);
  CHECK(numbers[0] == 1 && numbers[2] == 3);
  catches(staysInside, flags);
  CHECK(raise(SIGUSR1) == 0);
  catches(leaves, flags);
  for (int k = 0; k < 3; k++) jumpOut();
  if (memory) CHECK(sigaltstack(&off, NULL) == 0);
}
static void everyStack(void) {
  char local[STACK_BYTES], *allocated = malloc(STACK_BYTES);
  on(NULL, 0);
  on(fixed, SA_ONSTACK);
  on(allocated, SA_ONSTACK);
  /* Between the frames of the thread's own stack. */
  on(local, SA_ONSTACK);
  free(allocated);
}
static void *onThread(void *unused) { return everyStack(), unused; }

void checkStacks(void) {
  struct sigaction old;
  pthread_t thread;
  CHECK(sigaction(SIGUSR1, NULL, &old) == 0);
  everyStack();
  CHECK(pthread_create(&thread, NULL, onThread, NULL) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(sigaction(SIGUSR1, &old, NULL) == 0);
}
