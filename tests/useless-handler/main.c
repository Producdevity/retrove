/* A jump to nowhere, whose handler returns without repairing anything. */
#include <signal.h>
#include <stdio.h>

#define NOWHERE 0x7ffffff0u

static volatile int calls;
static void useless(int number) { calls++; }

int main(void) {
  signal(SIGSEGV, useless);
  signal(SIGBUS, useless);
  ((void (*)(void))NOWHERE)();
  printf("returned after %d calls\n", calls);
  return 0;
}
