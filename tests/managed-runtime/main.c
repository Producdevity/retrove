/* What the Mono runtime and the Boehm collector inside Unity ask of iOS. */
#include <unistd.h>

#include "checks.h"

int failures;

void awaitFlag(volatile int *flag) {
  while (!*flag) usleep(500);
}

int main(void) {
  checkSuspension();
  checkCollector();
  checkSignals();
  checkFaults();
  checkSystem();
  checkMessages();
  checkTiming();
  checkStacks();
  checkConditional();
  checkCallbacks();
  checkPausing();
  checkExits();
  checkArrivals();
  return failures;
}
