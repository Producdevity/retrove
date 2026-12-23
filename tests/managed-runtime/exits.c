/* Each thread's own errno, and pthread_exit in functions the system calls back. */
#include <fcntl.h>
#include <search.h>
#include <semaphore.h>
#include <signal.h>
#include <stdlib.h>
#include <unistd.h>

#include "checks.h"

enum { ROUNDS = 40 };
static sem_t *closed;
static volatile int ready, handled, done, after, order[8], count;
static pthread_key_t key;

static pthread_t start(void *(*run)(void *), void *argument) {
  pthread_t thread;
  ready = done = after = count = 0;
  CHECK(pthread_create(&thread, NULL, run, argument) == 0);
  return thread;
}
static int join(pthread_t thread) {
  void *result = (void *)-3;
  CHECK(pthread_join(thread, &result) == 0);
  return (int)result;
}
static void fails(void) { CHECK(open("/Documents/none/at/all", O_RDONLY) == -1 && errno == ENOENT); }

static void *keeps(void *mains) {
  CHECK(errno == 0 && &errno != mains);
  errno = 77;
  ready = 1;
  while (!after) usleep(200);
  CHECK(errno == 77);
  return pthread_self();
}
static void own(void) {
  fails();
  pthread_t thread = start(keeps, &errno);
  awaitFlag(&ready);
  CHECK(errno == ENOENT);
  fails();
  after = 1;
  CHECK((pthread_t)join(thread) == thread);
}

static void changes(int number) {
  errno = 99;
  handled++;
}
static void *waits(void *unused) {
  ready = 1;
  int result = sem_wait(closed), error = errno;
  done = 1;
  return (void *)(result == -1 ? error : -1);
}
/* A wait that a signal ends fails with EINTR, whatever its handler and other threads fail with. */
static void interrupted(void) {
  signal(SIGUSR1, changes);
  siginterrupt(SIGUSR1, 1);
  for (int round = 0; round < ROUNDS; round++) {
    pthread_t thread = start(waits, NULL);
    awaitFlag(&ready);
    int before = handled;
    /* A signal that comes before the wait does not end it: send another. */
    while (!done) {
      usleep(1000);
      CHECK(pthread_kill(thread, SIGUSR1) == 0);
      fails();
      for (int k = 0; !done && k < 500; k++) usleep(1000);
    }
    CHECK(join(thread) == EINTR && handled > before);
  }
  signal(SIGUSR1, SIG_DFL);
}

static void note(void *number) { order[count++] = (int)number; }
static void slowly(void *number) {
  usleep(1000);
  note(number);
}
static int leaves(const void *key, const void *element) {
  pthread_cleanup_push(slowly, (void *)1);
  if (*(int *)key) usleep(1000);
  pthread_exit((void *)7);
  pthread_cleanup_pop(0);
  return 0;
}
static int find(int (*compare)(const void *, const void *), int waits) {
  size_t one = 1;
  int element = 0;
  return lfind(&waits, &element, &one, sizeof element, compare) == &element;
}
static int deeper(const void *key, const void *element) {
  pthread_cleanup_push(note, (void *)2);
  find(leaves, *(int *)key);
  after = 1;
  pthread_cleanup_pop(1);
  return 0;
}
static void *finds(void *kind) {
  pthread_setspecific(key, (void *)4);
  pthread_cleanup_push(note, (void *)5);
  pthread_cleanup_pop(1);
  pthread_cleanup_push(note, (void *)3);
  find((int)kind & 1 ? deeper : leaves, (int)kind & 2);
  after = 1;
  pthread_cleanup_pop(1);
  return (void *)8;
}
static void exits(void) {
  CHECK(pthread_key_create(&key, note) == 0);
  for (int round = 0; round < ROUNDS; round++) {
    int nested = round & 1;
    CHECK(join(start(finds, (void *)(round & 3))) == 7 && !after);
    CHECK(count == 4 + nested && order[0] == 5 && order[1] == 1);
    CHECK(order[2] == (nested ? 2 : 3) && order[2 + nested] == 3 && order[3 + nested] == 4);
  }
  CHECK(pthread_key_delete(key) == 0);
}

void checkExits(void) {
  closed = sem_open("/retrove.never", O_CREAT, 0600, 0);
  own();
  interrupted();
  exits();
  CHECK(sem_close(closed) == 0 && sem_unlink("/retrove.never") == 0);
}
