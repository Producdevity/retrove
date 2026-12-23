/* Every signal is handled, whatever the thread that it is for does as it comes. */
#include <fcntl.h>
#include <semaphore.h>
#include <signal.h>
#include <time.h>
#include <unistd.h>

#include "checks.h"

enum { SENT = 60, PATIENCE = 5 };
static sem_t *closed;
static semaphore_t never;
static volatile int handled, over;
static volatile unsigned turns;
static pthread_t handledOn;

static void handle(int number) {
  handledOn = pthread_self();
  handled++;
}
static void inSemaphore(void) { semaphore_wait(never); }
static void inNamed(void) { sem_wait(closed); }
static void inSleep(void) { usleep(300); }
static void inCalls(void) { sched_yield(); }
static void inLoop(void) {}
static void inSuspend(void) {
  sigset_t set, before;
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  pthread_sigmask(SIG_BLOCK, &set, &before);
  turns++;
  if (!over) sigsuspend(&before);
  pthread_sigmask(SIG_SETMASK, &before, NULL);
}
static void *repeat(void *call) {
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  pthread_sigmask(SIG_UNBLOCK, &set, NULL);
  while (!over) {
    turns++;
    ((void (*)(void))call)();
  }
  return NULL;
}
static int arrives(int before) {
  for (time_t start = time(NULL); handled == before;) {
    if (time(NULL) - start > PATIENCE) return 0;
    usleep(100);
  }
  return 1;
}
static void every(void (*call)(void), int timer) {
  pthread_t thread;
  over = turns = 0;
  CHECK(pthread_create(&thread, NULL, repeat, (void *)call) == 0);
  while (!turns) usleep(100);
  for (int sent = 0; sent < SENT; sent++) {
    int before = handled;
    /* At different moments of what the thread does. */
    for (volatile int k = 0; k < sent * 37; k++) {}
    CHECK((timer ? (int)ualarm(1 + sent * 20, 0) : pthread_kill(thread, SIGALRM)) == 0);
    int arrived = arrives(before);
    CHECK(arrived);
    if (!arrived) break;
    CHECK(handled == before + 1 && pthread_equal(handledOn, thread));
  }
  over = 1;
  /* Only to end a sigsuspend: the thread may be gone already. */
  pthread_kill(thread, SIGALRM);
  semaphore_signal(never);
  sem_post(closed);
  CHECK(pthread_join(thread, NULL) == 0);
  while (sem_trywait(closed) == 0) {}
  while (semaphore_timedwait(never, (mach_timespec_t){0, 0}) == KERN_SUCCESS) {}
}

void checkArrivals(void) {
  void (*const calls[])(void) = {inSemaphore, inNamed, inSleep, inCalls, inLoop, inSuspend};
  sigset_t set;
  sigemptyset(&set);
  sigaddset(&set, SIGALRM);
  closed = sem_open("/retrove.closed", O_CREAT, 0600, 0);
  CHECK(semaphore_create(mach_task_self(), &never, SYNC_POLICY_FIFO, 0) == KERN_SUCCESS);
  CHECK(sigprocmask(SIG_BLOCK, &set, NULL) == 0);
  signal(SIGALRM, handle);
  for (int k = 0; k < sizeof calls / sizeof *calls; k++)
    for (int timer = 0; timer < 2; timer++) every(calls[k], timer);
  signal(SIGALRM, SIG_DFL);
  CHECK(sigprocmask(SIG_UNBLOCK, &set, NULL) == 0);
  CHECK(semaphore_destroy(mach_task_self(), never) == KERN_SUCCESS);
  CHECK(sem_close(closed) == 0 && sem_unlink("/retrove.closed") == 0);
}
