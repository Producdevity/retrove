/* The process's own view of itself, its terminal, its children and its jumps. */
#include <crt_externs.h>
#include <mach-o/dyld.h>
#include <setjmp.h>
#include <signal.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

#include "check.h"

static void program(void) {
  char path[256];
  uint32_t size = sizeof path, small = 4;
  CHECK(_NSGetExecutablePath(path, &size) == 0);
  CHECK(size == sizeof path);
  CHECK(_NSGetExecutablePath(path, &small) == -1);
  CHECK(small == strlen(path) + 1);
  CHECK(*_NSGetArgc() == 1);
  CHECK(!strcmp((*_NSGetArgv())[0], path));
  CHECK((*_NSGetArgv())[1] == NULL);
  CHECK(!strcmp(*_NSGetProgname(), strrchr(path, '/') + 1));
}

static int listed(const char *entry) {
  for (char **at = *_NSGetEnviron(); *at; at++)
    if (!strcmp(*at, entry)) return 1;
  return 0;
}

static void environment(void) {
  CHECK(!listed("COLOUR=red"));
  setenv("COLOUR", "red", 1);
  CHECK(listed("COLOUR=red"));
  setenv("COLOUR", "blue", 1);
  CHECK(listed("COLOUR=blue") && !listed("COLOUR=red"));
  unsetenv("COLOUR");
  CHECK(!listed("COLOUR=blue"));
}

static void terminal(void) {
  struct termios mode;
  memset(&mode, 0xff, sizeof mode);
  FAILS(tcgetattr(0, &mode), ENOTTY);
  FAILS(tcgetattr(99, &mode), EBADF);
  FAILS(tcsetattr(0, TCSANOW, &mode), ENOTTY);
  FAILS(tcsetattr(0, 9, &mode), EINVAL);
  FAILS(tcflush(0, TCIOFLUSH), ENOTTY);
  FAILS(tcflush(0, 9), EINVAL);
  FAILS(tcgetpgrp(0), ENOTTY);
  cfmakeraw(&mode);
  CHECK(!(mode.c_lflag & (ECHO | ICANON | ISIG | IEXTEN)));
  CHECK(mode.c_lflag & FLUSHO);
  CHECK(!(mode.c_iflag & (ICRNL | IXON | BRKINT)) && mode.c_iflag & IGNBRK);
  CHECK(!(mode.c_oflag & OPOST) && mode.c_oflag & ONLCR);
  CHECK((mode.c_cflag & CSIZE) == CS8 && !(mode.c_cflag & PARENB));
  CHECK(mode.c_cc[VMIN] == 1 && mode.c_cc[VTIME] == 0);
  CHECK(cfsetispeed(&mode, B9600) == 0 && cfsetospeed(&mode, B38400) == 0);
  CHECK(cfgetispeed(&mode) == B9600 && cfgetospeed(&mode) == B38400);
  CHECK(cfsetspeed(&mode, B19200) == 0);
  CHECK(cfgetispeed(&mode) == B19200 && cfgetospeed(&mode) == B19200);
}

static void identity(void) {
  int status;
  FAILS(wait(&status), ECHILD);
  FAILS(waitpid(-1, &status, WNOHANG), ECHILD);
  FAILS(wait4(-1, &status, 0, NULL), ECHILD);
  CHECK(setuid(getuid()) == 0 && setgid(getgid()) == 0);
  FAILS(setuid(0), EPERM);
  FAILS(setegid(0), EPERM);
  CHECK(setreuid(-1, getuid()) == 0);
  FAILS(setregid(0, -1), EPERM);
  FAILS(setsid(), EPERM);
  FAILS(setpgid(0, 0), EPERM);
}

static void signalStack(void) {
  static char memory[SIGSTKSZ];
  stack_t stack = {memory, sizeof memory, 0}, old;
  CHECK(sigaltstack(NULL, &old) == 0);
  CHECK(old.ss_flags == SS_DISABLE);
  CHECK(sigaltstack(&stack, &old) == 0);
  CHECK(sigaltstack(NULL, &old) == 0);
  CHECK(old.ss_sp == memory && old.ss_size == sizeof memory && old.ss_flags == 0);
  stack.ss_size = 1024;
  FAILS(sigaltstack(&stack, NULL), ENOMEM);
  stack.ss_flags = 1;
  FAILS(sigaltstack(&stack, NULL), EINVAL);
  stack.ss_flags = SS_DISABLE;
  CHECK(sigaltstack(&stack, NULL) == 0);
  CHECK(sigaltstack(NULL, &old) == 0 && old.ss_flags == SS_DISABLE);
}

static sigjmp_buf jump;
static void leave(int number) { siglongjmp(jump, number); }

static void jumps(void) {
  jmp_buf plain;
  volatile int passes = 0;
  int value = sigsetjmp(jump, 1);
  if (!value) {
    signal(SIGUSR1, leave);
    raise(SIGUSR1);
    CHECK(!"raise returned");
  }
  CHECK(value == SIGUSR1);
  value = _setjmp(plain);
  if (++passes == 1) _longjmp(plain, 0);
  CHECK(value == 1 && passes == 2);
}

void checkProcess(void) {
  program();
  environment();
  terminal();
  identity();
  signalStack();
  jumps();
}
