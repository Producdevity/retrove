/* thread_suspend, thread_get_state and their relatives, on threads that run, wait and suspend themselves. */
#include <mach/thread_policy.h>
#include <mach/thread_status.h>
#include <semaphore.h>
#include <unistd.h>

#include "checks.h"

#define ARM __attribute__((naked, noinline, target("arm")))
#define THUMB __attribute__((naked, noinline, target("thumb")))
#define SEED 0x11110000u

typedef struct {
  volatile int ready, stop;
  unsigned left[13];
  float singles[2];
} Spin;

/* Fills r1 to r12 with SEED + n, then loops on registers alone until r0->stop; stores them again after it. */
#define SPIN                                                                                      \
  "push {r4-r11, lr}\n push {r0, r1}\n"                                                           \
  "vldr s16, [r0, #60]\n vldr s17, [r0, #64]\n"                                                   \
  "movw r1, #1\n movt r1, #0x1111\n movw r2, #2\n movt r2, #0x1111\n movw r3, #3\n movt r3, #0x1111\n" \
  "movw r4, #4\n movt r4, #0x1111\n movw r5, #5\n movt r5, #0x1111\n movw r6, #6\n movt r6, #0x1111\n" \
  "movw r7, #7\n movt r7, #0x1111\n movw r8, #8\n movt r8, #0x1111\n movw r9, #9\n movt r9, #0x1111\n" \
  "movw r10, #10\n movt r10, #0x1111\n movw r11, #11\n movt r11, #0x1111\n movw r12, #12\n movt r12, #0x1111\n" \
  "movs lr, #1\n str lr, [r0]\n cmp r1, r2\n"                                                     \
  "1: ldr lr, [r0, #4]\n teq lr, #0\n beq 1b\n"                                                   \
  "pop {r0, lr}\n add r0, r0, #8\n stmia r0, {r0-r12}\n pop {r4-r11, pc}\n"
ARM static void spinArm(Spin *spin) { __asm__(SPIN); }
THUMB static void spinThumb(Spin *spin) {
  __asm__("push {r4-r11, lr}\n push {r0, r1}\n vldr s16, [r0, #60]\n vldr s17, [r0, #64]\n"
          "movw r1, #1\n movt r1, #0x1111\n movw r4, #4\n movt r4, #0x1111\n movw r11, #11\n movt r11, #0x1111\n"
          "mov.w lr, #1\n str.w lr, [r0]\n"
          "1: ldr r2, [r0, #4]\n cmp r2, #0\n beq 1b\n"
          "pop {r0, r1}\n str r4, [r0, #24]\n pop {r4-r11, pc}\n");
}
static void *runArm(void *spin) { return spinArm(spin), NULL; }
static void *runThumb(void *spin) { return spinThumb(spin), NULL; }

static kern_return_t stateOf(thread_act_t thread, arm_thread_state_t *state) {
  mach_msg_type_number_t count = ARM_THREAD_STATE_COUNT;
  kern_return_t status = thread_get_state(thread, ARM_THREAD_STATE, (thread_state_t)state, &count);
  CHECK(status != KERN_SUCCESS || count == ARM_THREAD_STATE_COUNT);
  return status;
}

static int onStack(pthread_t thread, unsigned sp) {
  char *top = pthread_get_stackaddr_np(thread);
  return sp < (unsigned)top && sp >= (unsigned)top - pthread_get_stacksize_np(thread);
}

/* The registers of a thread caught in a loop that makes no calls are the loop's own. */
static void spinning(void) {
  Spin spin = {0, 0, {0}, {1.5f, -2.25f}};
  arm_thread_state_t state, again;
  arm_vfp_state_t floats;
  mach_msg_type_number_t count = ARM_VFP_STATE_COUNT;
  pthread_t thread;
  CHECK(pthread_create(&thread, NULL, runArm, &spin) == 0);
  thread_act_t port = pthread_mach_thread_np(thread);
  awaitFlag(&spin.ready);
  for (int round = 0; round < 20; round++) {
    CHECK(thread_suspend(port) == KERN_SUCCESS);
    CHECK(stateOf(port, &state) == KERN_SUCCESS);
    for (unsigned n = 1; n < 13; n++) CHECK(state.__r[n] == SEED + n);
    CHECK(state.__r[0] == (unsigned)&spin);
    CHECK(onStack(thread, state.__sp));
    CHECK(state.__pc >= (unsigned)spinArm && state.__pc < (unsigned)spinArm + 200);
    CHECK(!(state.__cpsr & 0x20));
    CHECK(stateOf(port, &again) == KERN_SUCCESS && !memcmp(&state, &again, sizeof state));
    CHECK(thread_resume(port) == KERN_SUCCESS);
  }
  CHECK(thread_get_state(port, ARM_VFP_STATE, (thread_state_t)&floats, &count) == KERN_SUCCESS);
  CHECK(count == ARM_VFP_STATE_COUNT && !memcmp(&floats.__r[16], spin.singles, sizeof spin.singles));
  /* Changed registers are what the thread goes on with. */
  CHECK(thread_suspend(port) == KERN_SUCCESS && stateOf(port, &state) == KERN_SUCCESS);
  state.__r[7] = 0xabcdef01;
  CHECK(thread_set_state(port, ARM_THREAD_STATE, (thread_state_t)&state, ARM_THREAD_STATE_COUNT) == KERN_SUCCESS);
  spin.stop = 1;
  CHECK(thread_resume(port) == KERN_SUCCESS);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(spin.left[7] == 0xabcdef01 && spin.left[8] == SEED + 8);
  CHECK(thread_suspend(port) != KERN_SUCCESS && stateOf(port, &state) != KERN_SUCCESS);
}

static void thumb(void) {
  Spin spin = {0};
  arm_thread_state_t state;
  pthread_t thread;
  CHECK(pthread_create(&thread, NULL, runThumb, &spin) == 0);
  thread_act_t port = pthread_mach_thread_np(thread);
  awaitFlag(&spin.ready);
  CHECK(thread_suspend(port) == KERN_SUCCESS && stateOf(port, &state) == KERN_SUCCESS);
  CHECK(state.__cpsr & 0x20 && !(state.__pc & 1));
  CHECK(state.__pc >= ((unsigned)spinThumb & ~1u) && state.__pc < (unsigned)spinThumb + 120);
  CHECK(state.__r[4] == SEED + 4 && state.__r[11] == SEED + 11);
  state.__r[4]++;
  CHECK(thread_set_state(port, ARM_THREAD_STATE, (thread_state_t)&state, ARM_THREAD_STATE_COUNT) == KERN_SUCCESS);
  spin.stop = 1;
  CHECK(thread_resume(port) == KERN_SUCCESS && pthread_join(thread, NULL) == 0);
  CHECK(spin.left[4] == SEED + 5);
}

/* Waits in a host call with r4 to r11 holding values no memory has. */
ARM static int waitWith(int (*call)(void *), void *argument, volatile int *ready) {
  __asm__("push {r4-r11, lr}\n sub sp, sp, #4\n mov r12, r0\n mov r0, r1\n"
          "movw r4, #4\n movt r4, #0x1111\n movw r5, #5\n movt r5, #0x1111\n movw r6, #6\n movt r6, #0x1111\n"
          "movw r8, #8\n movt r8, #0x1111\n movw r10, #10\n movt r10, #0x1111\n movw r11, #11\n movt r11, #0x1111\n"
          "mov r1, #1\n str r1, [r2]\n blx r12\n add sp, sp, #4\n"
          "sub r1, r11, #11\n movw r2, #0\n movt r2, #0x1111\n cmp r1, r2\n movne r0, #99\n pop {r4-r11, pc}\n");
}
typedef struct {
  int (*call)(void *);
  void *argument;
  volatile int ready;
} Wait;
__attribute__((disable_tail_calls)) static void *runWait(void *wait) {
  Wait *at = wait;
  return (void *)waitWith(at->call, at->argument, &at->ready);
}
static void waiting(int (*call)(void *), void *argument, void (*wake)(void *)) {
  Wait wait = {call, argument, 0};
  arm_thread_state_t state;
  pthread_t thread;
  void *result = NULL;
  CHECK(pthread_create(&thread, NULL, runWait, &wait) == 0);
  thread_act_t port = pthread_mach_thread_np(thread);
  awaitFlag(&wait.ready);
  usleep(SETTLE);
  CHECK(thread_suspend(port) == KERN_SUCCESS && stateOf(port, &state) == KERN_SUCCESS);
  /* The C functions between use r4 to r7. */
  CHECK(state.__r[8] == SEED + 8 && state.__r[10] == SEED + 10 && state.__r[11] == SEED + 11);
  CHECK(onStack(thread, state.__sp));
  wake(argument);
  usleep(3000);
  CHECK(thread_resume(port) == KERN_SUCCESS);
  CHECK(pthread_join(thread, &result) == 0 && result == NULL);
}
static int waitSemaphore(void *semaphore) { return semaphore_wait(*(semaphore_t *)semaphore); }
static void signalSemaphore(void *semaphore) { semaphore_signal(*(semaphore_t *)semaphore); }
static int lock(void *mutex) { return pthread_mutex_lock(mutex) || pthread_mutex_unlock(mutex); }
static void unlock(void *mutex) { pthread_mutex_unlock(mutex); }
static void nothing(void *argument) {}

static void waits(void) {
  semaphore_t semaphore;
  pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
  CHECK(semaphore_create(mach_task_self(), &semaphore, SYNC_POLICY_FIFO, 0) == KERN_SUCCESS);
  waiting(waitSemaphore, &semaphore, signalSemaphore);
  pthread_mutex_lock(&mutex);
  waiting(lock, &mutex, unlock);
  waiting((int (*)(void *))usleep, (void *)300000, nothing);
  semaphore_destroy(mach_task_self(), semaphore);
}

typedef struct {
  volatile unsigned count;
  volatile int stop;
} Counter;
static void *counting(void *argument) {
  Counter *counter = argument;
  while (!counter->stop) {
    counter->count++;
    if (!(counter->count & 0xfff)) sched_yield();
  }
  return NULL;
}
static int suspensions(thread_act_t port) {
  thread_basic_info_data_t info;
  mach_msg_type_number_t count = THREAD_BASIC_INFO_COUNT;
  CHECK(thread_info(port, THREAD_BASIC_INFO, (thread_info_t)&info, &count) == KERN_SUCCESS);
  return info.suspend_count;
}
static void nesting(void) {
  Counter counter = {0};
  pthread_t thread;
  CHECK(pthread_create(&thread, NULL, counting, &counter) == 0);
  thread_act_t port = pthread_mach_thread_np(thread);
  while (!counter.count) usleep(500);
  CHECK(thread_resume(port) == KERN_FAILURE);
  CHECK(thread_suspend(port) == KERN_SUCCESS && thread_suspend(port) == KERN_SUCCESS);
  CHECK(suspensions(port) == 2);
  unsigned before = counter.count;
  usleep(10000);
  CHECK(counter.count == before);
  CHECK(thread_resume(port) == KERN_SUCCESS && suspensions(port) == 1);
  usleep(5000);
  CHECK(counter.count == before);
  CHECK(thread_resume(port) == KERN_SUCCESS && suspensions(port) == 0);
  for (int tries = 0; tries < 2000 && counter.count == before; tries++) usleep(500);
  CHECK(counter.count != before);
  counter.stop = 1;
  CHECK(pthread_join(thread, NULL) == 0);
}

static volatile int asleep, awake;
static void *sleeper(void *argument) {
  asleep = 1;
  kern_return_t status = thread_suspend(mach_thread_self());
  awake = 1;
  return (void *)status;
}
static void itself(void) {
  pthread_t thread;
  void *status;
  CHECK(pthread_create(&thread, NULL, sleeper, NULL) == 0);
  awaitFlag(&asleep);
  thread_act_t port = pthread_mach_thread_np(thread);
  while (!suspensions(port)) usleep(500);
  usleep(5000);
  CHECK(!awake);
  CHECK(thread_resume(port) == KERN_SUCCESS);
  CHECK(pthread_join(thread, &status) == 0 && status == KERN_SUCCESS && awake);
}

typedef struct {
  thread_act_t main;
  volatile int go, stopped, done;
  volatile unsigned *count;
  int failed;
} Stopper;
/* Stops the main thread, which only counts, and looks at its registers. */
static void *stopMain(void *argument) {
  Stopper *at = argument;
  arm_thread_state_t state;
  awaitFlag(&at->go);
  for (int round = 0; round < 5; round++) {
    at->failed |= thread_suspend(at->main) != KERN_SUCCESS;
    unsigned before = *at->count;
    at->failed |= stateOf(at->main, &state) != KERN_SUCCESS;
    at->failed |= state.__sp > (unsigned)pthread_get_stackaddr_np(pthread_from_mach_thread_np(at->main));
    usleep(3000);
    at->failed |= *at->count != before;
    at->failed |= thread_resume(at->main) != KERN_SUCCESS;
    usleep(500);
  }
  at->done = 1;
  return NULL;
}
static void mainThread(void) {
  volatile unsigned count = 0;
  Stopper stopper = {mach_thread_self(), 0, 0, 0, &count, 0};
  pthread_t thread;
  CHECK(stopper.main == pthread_mach_thread_np(pthread_self()));
  CHECK(pthread_from_mach_thread_np(stopper.main) == pthread_self());
  CHECK(pthread_create(&thread, NULL, stopMain, &stopper) == 0);
  stopper.go = 1;
  while (!stopper.done) count++;
  CHECK(!stopper.failed && pthread_join(thread, NULL) == 0);
}

static void listing(void) {
  Counter counter = {0};
  pthread_t threads[2];
  thread_act_array_t list;
  mach_msg_type_number_t count;
  int found = 0;
  for (int n = 0; n < 2; n++) CHECK(pthread_create(&threads[n], NULL, counting, &counter) == 0);
  CHECK(task_threads(mach_task_self(), &list, &count) == KERN_SUCCESS && count == 3);
  for (unsigned n = 0; n < count; n++) {
    found += list[n] == mach_thread_self();
    for (int k = 0; k < 2; k++) found += list[n] == pthread_mach_thread_np(threads[k]);
    CHECK(mach_port_deallocate(mach_task_self(), list[n]) == KERN_SUCCESS);
  }
  CHECK(found == 3);
  CHECK(vm_deallocate(mach_task_self(), (vm_address_t)list, count * sizeof *list) == KERN_SUCCESS);
  counter.stop = 1;
  for (int n = 0; n < 2; n++) CHECK(pthread_join(threads[n], NULL) == 0);
}

/* Precedence is kept and read back; a real-time deadline is refused. */
static void policies(void) {
  thread_act_t self = mach_thread_self();
  thread_precedence_policy_data_t precedence = {7};
  thread_time_constraint_policy_data_t deadline = {1000, 100, 500, 1};
  mach_msg_type_number_t count = THREAD_PRECEDENCE_POLICY_COUNT;
  boolean_t standard = 0;
  CHECK(thread_policy_get(self, THREAD_PRECEDENCE_POLICY, (thread_policy_t)&precedence, &count, &standard) == KERN_SUCCESS);
  CHECK(precedence.importance == 0 && standard && count == THREAD_PRECEDENCE_POLICY_COUNT);
  precedence.importance = -3;
  CHECK(thread_policy_set(self, THREAD_PRECEDENCE_POLICY, (thread_policy_t)&precedence, count) == KERN_SUCCESS);
  precedence.importance = standard = 0;
  CHECK(thread_policy_get(self, THREAD_PRECEDENCE_POLICY, (thread_policy_t)&precedence, &count, &standard) == KERN_SUCCESS);
  CHECK(precedence.importance == -3 && !standard);
  CHECK(thread_policy_set(self, THREAD_TIME_CONSTRAINT_POLICY, (thread_policy_t)&deadline,
                          THREAD_TIME_CONSTRAINT_POLICY_COUNT) == KERN_NOT_SUPPORTED);
}

void checkSuspension(void) {
  policies();
  spinning();
  thumb();
  waits();
  nesting();
  itself();
  mainThread();
  listing();
}
