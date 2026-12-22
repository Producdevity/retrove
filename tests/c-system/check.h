/* Each check that fails prints its line, so a passing program prints nothing. */
#pragma once
#include <errno.h>
#include <stdio.h>
#include <string.h>

extern int failures;
#define CHECK(expression) \
  ((expression) ? (void)0 : (void)(failures++, printf("%s:%d: %s (errno %d)\n", __FILE_NAME__, __LINE__, #expression, errno)))
#define FAILS(expression, code) \
  do { errno = 0; CHECK((expression) == -1); CHECK(errno == (code)); } while (0)

void checkProcess(void);
void checkMach(void);
void checkSockets(void);
void checkServices(void);
