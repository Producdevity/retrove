/* Bad accesses inside Thumb IT blocks: the handler repairs the pointer, and the rest of the block keeps its conditions. */
#include <signal.h>
#include <sys/ucontext.h>

#include "checks.h"

#define THUMB __attribute__((naked, noinline, target("thumb")))
#define IT_BITS 0x0600fc00u

static int word = 77, other = 5;
static volatile int faults;
static unsigned conditions[4];

/* Mends r0 first and r1 at the next fault, which are null until then. */
static void repair(int number, siginfo_t *info, void *data) {
  _STRUCT_ARM_THREAD_STATE *state = &((ucontext_t *)data)->uc_mcontext->__ss;
  if (faults < 4) conditions[faults] = state->__cpsr;
  faults++;
  if (state->__r[0] < 4096) state->__r[0] = (unsigned)&word;
  else state->__r[1] = (unsigned)&other;
}

THUMB static int thenElse(int *a, int *b, int equal) {
  __asm__("push {r5, lr}\n movs r5, #1\n cmp r2, #1\n"
          "ite eq\n ldreq r3, [r0]\n movne r5, #9\n"
          "mov r0, r5\n pop {r5, pc}\n");
}
/* 32-bit instructions, a second fault and the flags of a comparison inside the block. */
THUMB static int longBlock(int *a, int *b, int equal) {
  __asm__("push {r4-r8, lr}\n movs r5, #1\n movs r6, #1\n cmp r2, #1\n"
          "ittet eq\n ldreq.w r8, [r0]\n ldreq.w r7, [r1]\n movwne r5, #1000\n addeq.w r6, r8, r7\n"
          "add.w r0, r5, r6\n pop {r4-r8, pc}\n");
}
THUMB static int compares(int *a, int *b, int equal) {
  __asm__("push {r5, lr}\n movs r5, #1\n cmp r2, #1\n"
          "ittt eq\n ldreq r3, [r0]\n cmpeq r3, #76\n moveq r5, #9\n"
          "mov r0, r5\n pop {r5, pc}\n");
}
/* The block ends with a return; its adds changes no flags. */
THUMB static int returns(int *a, int *b, int equal) {
  __asm__("mov r3, r0\n cmp r2, #1\n"
          "ittt eq\n ldreq r0, [r0]\n addeq r0, r0, #1\n bxeq lr\n"
          "movs r0, #0\n bx lr\n");
}

static const struct {
  const char *name;
  int (*run)(int *, int *, int);
  int faults, taken, skipped;
} blocks[] = {
    {"then, else", thenElse, 1, 1, 9},
    {"long", longBlock, 2, 83, 1001},
    {"compares", compares, 1, 1, 1},
    {"returns", returns, 1, 78, 0},
};

/* ITSTATE as the CPSR holds it: bits 7 to 2 at 15 to 10, and bits 1 and 0 at 26 and 25. */
static unsigned state(unsigned it) { return (it >> 2) << 10 | (it & 3) << 25; }

static void everyBlock(void) {
  for (unsigned k = 0; k < sizeof blocks / sizeof *blocks; k++) {
    int failed = failures;
    for (int turn = 0; turn < 3; turn++) {
      CHECK(blocks[k].run(&word, &other, 1) == blocks[k].taken);
      CHECK(blocks[k].run(&word, &other, 0) == blocks[k].skipped);
      faults = 0;
      {int got = blocks[k].run(NULL, NULL, 1); if (got != blocks[k].taken) printf("q.c:1: %s turn %d got %d faults %d cpsr %x\n", blocks[k].name, turn, got, faults, conditions[0]);}
      CHECK(faults == blocks[k].faults);
      CHECK(blocks[k].run(NULL, NULL, 0) == blocks[k].skipped);
      CHECK(faults == blocks[k].faults);
    }
    if (failures != failed) printf("  in %s\n", blocks[k].name);
  }
  faults = 0;
  CHECK(thenElse(NULL, NULL, 1) == 1 && (conditions[0] & IT_BITS) == state(0x0c));
  faults = 0;
  CHECK(longBlock(NULL, NULL, 1) == 83);
  CHECK((conditions[0] & IT_BITS) == state(0x05) && (conditions[1] & IT_BITS) == state(0x0a));
}
static void *onThread(void *unused) { return everyBlock(), unused; }

void checkConditional(void) {
  struct sigaction action, old;
  pthread_t thread;
  action.sa_sigaction = repair;
  action.sa_flags = SA_SIGINFO;
  sigemptyset(&action.sa_mask);
  CHECK(sigaction(SIGSEGV, &action, &old) == 0);
  everyBlock();
  CHECK(pthread_create(&thread, NULL, onThread, NULL) == 0);
  CHECK(pthread_join(thread, NULL) == 0);
  CHECK(sigaction(SIGSEGV, &old, NULL) == 0);
}
