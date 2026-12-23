// The newer Darwin headers ask the system whether FD_SET stays inside its set; iOS 7 cannot answer.
#include <sys/select.h>

int __darwin_check_fd_set_overflow(int descriptor, const void *set, int unlimited) {
  return descriptor >= 0 && descriptor < FD_SETSIZE;
}
