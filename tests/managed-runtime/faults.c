/* Bad memory accesses that a signal handler turns into recovered errors, as Mono turns them into exceptions. */
#include <setjmp.h>
#include <libkern/OSCacheControl.h>
#include <signal.h>
#include <stddef.h>
#include <string.h>
#include <sys/ucontext.h>
#include <unistd.h>

#include "checks.h"

#define ARM __attribute__((naked, noinline, target("arm")))
#define THUMB __attribute__((naked, noinline, target("thumb")))
#define RECOVERED 0x5afe

typedef struct {
  volatile int count;
  int code;
  void *address;
  unsigned r[13], sp, lr, pc, cpsr;
  int onStack;
} Fault;
static Fault last;
static char alternate[SIGSTKSZ];

static int within(const void *pointer, const char *memory, size_t bytes) {
  return (const char *)pointer >= memory && (const char *)pointer < memory + bytes;
}

/* Where the handler sends the thread: returns RECOVERED to the caller of the function that faulted. */
ARM static void unwindTo(void) {
  __asm__("movw r0, #0x5afe\n vpop {d8}\n pop {r4-r11, pc}\n");
}
static void handler(int number, siginfo_t *info, void *data) {
  ucontext_t *context = data;
  _STRUCT_ARM_THREAD_STATE *state = &context->uc_mcontext->__ss;
  last.count++;
  last.code = number;
  last.address = info->si_addr;
  last.onStack = within(&context, alternate, sizeof alternate);
  memcpy(last.r, state->__r, sizeof last.r);
  last.sp = state->__sp;
  last.lr = state->__lr;
  last.pc = state->__pc;
  last.cpsr = state->__cpsr;
  CHECK(context->uc_mcontext->__es.__far == (unsigned)info->si_addr);
  state->__pc = (unsigned)unwindTo;
  state->__cpsr &= ~0x20u;
}

/* Functions with a frame that unwindTo pops. r0 is the bad pointer, r1 the place whose address is the access. */
#define FAULTING(set, name, access)                                                                 \
  set static int name(void *pointer, unsigned *seen) {                                              \
    __asm__("push {r4-r11, lr}\n vpush {d8}\n mov r4, #44\n mov r11, #111\n"                          \
            "adr r2, 1f\n str r2, [r1]\n b.w 1f\n .align 2\n 1: " access "\n"                         \
            "mov r0, #0\n vpop {d8}\n pop {r4-r11, pc}\n");                                           \
  }
FAULTING(THUMB, loadThumb, "ldr.w r3, [r0, #8]")
FAULTING(THUMB, storeThumb, "str.w r3, [r0], #4")
FAULTING(THUMB, byteThumb, "ldrb.w r0, [r0, r4]")
FAULTING(THUMB, pairThumb, "ldrd r2, r3, [r0, #16]!")
FAULTING(THUMB, listThumb, "ldmia.w r0!, {r2, r3, r4, r11}")
FAULTING(THUMB, floatThumb, "vldr d8, [r0, #24]")
#undef FAULTING
#define FAULTING(name, access)                                                                      \
  ARM static int name(void *pointer, unsigned *seen) {                                              \
    __asm__("push {r4-r11, lr}\n vpush {d8}\n mov r4, #44\n mov r11, #111\n"                          \
            "adr r2, 1f\n str r2, [r1]\n 1: " access "\n"                                             \
            "mov r0, #0\n vpop {d8}\n pop {r4-r11, pc}\n");                                           \
  }
FAULTING(loadArm, "ldr r3, [r0, #8]")
FAULTING(storeArm, "stmib r0!, {r4, r11}")
FAULTING(halfArm, "ldrh r0, [r0, r4]")
FAULTING(neonArm, ".long 0xf4000a8f") /* vst1.32 {d0, d1}, [r0] */

static const struct {
  const char *name;
  int (*run)(void *, unsigned *);
  unsigned offset;
} accesses[] = {
    {"ldr thumb", loadThumb, 8},   {"str thumb", storeThumb, 0}, {"ldrb thumb", byteThumb, 44},
    {"ldrd thumb", pairThumb, 16}, {"ldm thumb", listThumb, 0},  {"vldr thumb", floatThumb, 24},
    {"ldr arm", loadArm, 8},       {"stmib arm", storeArm, 4},   {"ldrh arm", halfArm, 44},
    {"vst1 arm", neonArm, 0},
};

/* The registers the handler sees are those before the faulting instruction, whatever it is. */
static void everyAccess(int onAlternate) {
  unsigned words[16] = {0};
  for (unsigned k = 0; k < sizeof accesses / sizeof *accesses; k++) {
    unsigned at = 0;
    int before = last.count, failed = failures;
    memset(&last.r, 0, sizeof last.r);
    CHECK(accesses[k].run(words, &at) == 0);
    CHECK(last.count == before);
    CHECK(accesses[k].run(NULL, &at) == RECOVERED);
    CHECK(last.count == before + 1);
    CHECK(last.address == (void *)accesses[k].offset);
    CHECK((last.pc & ~1u) == (at & ~1u));
    CHECK(last.r[0] == 0 && last.r[1] == (unsigned)&at);
    CHECK(last.r[4] == 44 && last.r[11] == 111);
    CHECK(((last.cpsr >> 5) & 1) == ((unsigned)accesses[k].run & 1));
    CHECK(last.onStack == onAlternate);
    if (failures != failed) printf("  in %s\n", accesses[k].name);
  }
}

typedef struct Object Object;
struct Object {
  int (*const *methods)(Object *);
  int field;
};
__attribute__((noinline)) static int callMethod(Object *object) { return object->methods[1](object) + 1; }
__attribute__((noinline)) static int sum(Object *object, int turns) {
  int total = 0;
  for (int k = 0; k < turns; k++) total += *(volatile int *)&object->field;
  return total;
}

static sigjmp_buf recovery;
static void leave(int number, siginfo_t *info, void *context) {
  last.count++;
  last.address = info->si_addr;
  siglongjmp(recovery, number);
}

/* The way the collector probes memory: siglongjmp out of the handler, again and again. */
static void probing(void) {
  struct sigaction action, old;
  sigset_t mask;
  Object good = {NULL, 3}, *volatile null = NULL;
  void (*volatile wild)(void);
  volatile int result;
  action.sa_sigaction = leave;
  action.sa_flags = SA_SIGINFO | SA_ONSTACK;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(SIGSEGV, &action, &old) == 0);
  for (int k = 0; k < 40; k++) {
    int before = last.count;
    int number = sigsetjmp(recovery, 1);
    if (!number) {
      CHECK(sum(&good, 10) == 30);
      wild = (void (*)(void))(k & 4 ? 0u : 0x90000000u);
      if (k % 3 == 0) result = sum(null, 10);
      else if (k % 3 == 1) result = callMethod(null);
      else wild();
      CHECK(!"the access returned");
    }
    CHECK(number == SIGSEGV && last.count == before + 1);
    if (k % 3 == 0) CHECK(last.address == (void *)offsetof(Object, field));
    CHECK(sigprocmask(SIG_BLOCK, NULL, &mask) == 0 && !sigismember(&mask, SIGSEGV));
  }
  /* Past the last page of the main thread's stack. */
  volatile char *top = pthread_get_stackaddr_np(pthread_self());
  if (pthread_main_np() && !sigsetjmp(recovery, 1)) {
    (void)*(top + (1 << 20));
    CHECK(!"the stack has no end");
  }
  CHECK(sigaction(SIGSEGV, &old, NULL) == 0);
}

/* A handler that returns twice without any effect, and only then maps the code that was called. */
#define PATIENCE 3
static vm_address_t missing;
static void repairLate(int number, siginfo_t *info, void *context) {
  if (++last.count % PATIENCE) return;
  CHECK((unsigned)info->si_addr == missing);
  CHECK(vm_allocate(mach_task_self(), &missing, vm_page_size, VM_FLAGS_FIXED) == KERN_SUCCESS);
  *(unsigned *)missing = 0xe12fff1e; /* bx lr */
  CHECK(vm_protect(mach_task_self(), missing, vm_page_size, 0, VM_PROT_READ | VM_PROT_EXECUTE) == KERN_SUCCESS);
  sys_icache_invalidate((void *)missing, 4);
}
static void repairing(void) {
  struct sigaction action, old;
  last.count = 0;
  action.sa_sigaction = repairLate;
  action.sa_flags = SA_SIGINFO;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(SIGSEGV, &action, &old) == 0);
  CHECK(vm_allocate(mach_task_self(), &missing, vm_page_size, VM_FLAGS_ANYWHERE) == KERN_SUCCESS);
  /* Enough turns that the run would end if each did not start anew. */
  for (int turn = 1; turn <= 60; turn++) {
    CHECK(vm_deallocate(mach_task_self(), missing, vm_page_size) == KERN_SUCCESS);
    CHECK(((int (*)(int))missing)(turn) == turn);
    CHECK(last.count == PATIENCE * turn);
  }
  CHECK(vm_deallocate(mach_task_self(), missing, vm_page_size) == KERN_SUCCESS);
  CHECK(sigaction(SIGSEGV, &old, NULL) == 0);
}

static void withHandlers(void) {
  stack_t stack = {alternate, sizeof alternate, 0}, off = {NULL, 0, SS_DISABLE};
  everyAccess(0);
  CHECK(sigaltstack(&stack, NULL) == 0);
  everyAccess(1);
  probing();
  everyAccess(1);
  CHECK(sigaltstack(&off, NULL) == 0);
  repairing();
}
static void *onThread(void *unused) { return withHandlers(), unused; }

void checkFaults(void) {
  struct sigaction action, old;
  pthread_t thread;
  action.sa_sigaction = handler;
  action.sa_flags = SA_SIGINFO | SA_ONSTACK;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(SIGSEGV, &action, &old) == 0);
  withHandlers();
  CHECK(pthread_create(&thread, NULL, onThread, NULL) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(sigaction(SIGSEGV, &old, NULL) == 0);
}
