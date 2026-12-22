#include "check.h"

int failures;

int main(void) {
  checkProcess();
  checkMach();
  checkSockets();
  checkServices();
  return failures;
}
