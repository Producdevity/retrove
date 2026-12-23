/* Signals that arrive while the audio output runs its callback on a thread that waits in a system call. */
#include <errno.h>
#include <signal.h>
#include <string.h>
#include <sys/time.h>

#include "checks.h"

typedef void *AudioUnit;
typedef struct {
  unsigned type, subtype, manufacturer, flags, mask;
} Description;
typedef struct {
  int (*proc)(void *, unsigned *, const void *, unsigned, unsigned, void *);
  void *data;
} Callback;
void *AudioComponentFindNext(void *after, const Description *description);
int AudioComponentInstanceNew(void *component, AudioUnit *unit);
int AudioComponentInstanceDispose(AudioUnit unit);
int AudioUnitSetProperty(AudioUnit, unsigned id, unsigned scope, unsigned element, const void *, unsigned bytes);
int AudioUnitInitialize(AudioUnit unit);
int AudioOutputUnitStart(AudioUnit unit);
int AudioOutputUnitStop(AudioUnit unit);
enum { SetRenderCallback = 23, InputScope = 1, TURNS = 10000000 };

enum { RANG, DAMAGED, SILENT };
static volatile int rang, rendered, damaged;
static semaphore_t never;
static void ring(int number) { rang++; }

/*
 * Counts in r0 and r1 alike until the handler ran again, so a call that ends in r0 shows. The signal
 * stays away when the callback starts over a handler that has yet to run and blocks it.
 */
__attribute__((naked, noinline, target("arm"))) static int countUntil(volatile int *counter, int value, int turns) {
  __asm__("push {r4, lr}\n mov r3, r0\n mov lr, r1\n mov r0, #0\n mov r1, #0\n"
          "1: add r0, r0, #1\n add r1, r1, #1\n cmp r0, r1\n bne 2f\n cmp r1, r2\n beq 3f\n"
          "ldr r4, [r3]\n cmp r4, lr\n blt 1b\n mov r0, #0\n pop {r4, pc}\n"
          "2: mov r0, #1\n pop {r4, pc}\n"
          "3: mov r0, #2\n pop {r4, pc}\n");
}
static int render(void *data, unsigned *flags, const void *time, unsigned bus, unsigned frames, void *buffers) {
  int result = rendered ? RANG : countUntil(&rang, rang + 3, TURNS);
  damaged += result == DAMAGED;
  rendered += result != SILENT;
  return 0;
}

static AudioUnit output(void) {
  Description remoteIO = {'auou', 'rioc', 'appl', 0, 0};
  Callback callback = {render, NULL};
  AudioUnit unit = NULL;
  void *component = AudioComponentFindNext(NULL, &remoteIO);
  CHECK(component && AudioComponentInstanceNew(component, &unit) == 0);
  CHECK(AudioUnitSetProperty(unit, SetRenderCallback, InputScope, 0, &callback, sizeof callback) == 0);
  CHECK(AudioUnitInitialize(unit) == 0);
  return unit;
}
static void timer(int microseconds) {
  struct itimerval every = {{0, microseconds}, {0, microseconds}};
  CHECK(setitimer(ITIMER_PROF, &every, NULL) == 0);
}

void checkCallbacks(void) {
  struct sigaction action, old;
  sigset_t none;
  AudioUnit unit = output();
  action.sa_handler = ring;
  action.sa_flags = 0;
  sigemptyset(&action.sa_mask);
  sigemptyset(&none);
  CHECK(sigaction(SIGPROF, &action, &old) == 0);
  CHECK(semaphore_create(mach_task_self(), &never, SYNC_POLICY_FIFO, 0) == 0);
  timer(4000);
  CHECK(AudioOutputUnitStart(unit) == 0);
  while (!rendered) CHECK(semaphore_wait(never) == KERN_ABORTED);
  CHECK(rang >= 3 && !damaged);
  /* The handler runs in the callback alone, and still ends the call that waits for a signal. */
  rendered = 0;
  while (!rendered) FAILS(sigsuspend(&none), EINTR);
  timer(0);
  CHECK(!damaged);
  CHECK(AudioOutputUnitStop(unit) == 0);
  CHECK(AudioComponentInstanceDispose(unit) == 0);
  CHECK(semaphore_destroy(mach_task_self(), never) == 0);
  CHECK(sigaction(SIGPROF, &old, NULL) == 0);
}
