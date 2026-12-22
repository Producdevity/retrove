/* Named semaphores, the system log, locale text, time and random numbers. */
#define __STDC_WANT_LIB_EXT1__ 1
#include <fcntl.h>
#include <langinfo.h>
#include <pthread.h>
#include <semaphore.h>
#include <stdlib.h>
#include <syslog.h>
#include <time.h>

#include "check.h"

/* sys/timeb.h and asl.h are not among the headers this is built with. */
struct timeb {
  time_t time;
  unsigned short millitm;
  short timezone, dstflag;
};
int ftime(struct timeb *now);
typedef struct __asl_object_s *aslclient, *aslmsg;
#define ASL_TYPE_MSG 0
#define ASL_LEVEL_ERR 3
#define ASL_LEVEL_NOTICE 5
#define ASL_LEVEL_DEBUG 7
#define ASL_KEY_SENDER "Sender"
#define ASL_KEY_MSG "Message"
#define ASL_KEY_LEVEL "Level"
#define ASL_FILTER_MASK_UPTO(level) ((1 << ((level) + 1)) - 1)
aslclient asl_open(const char *ident, const char *facility, uint32_t options);
void asl_close(aslclient client);
int asl_set_filter(aslclient client, int filter);
aslmsg asl_new(uint32_t type);
void asl_free(aslmsg message);
int asl_set(aslmsg message, const char *key, const char *value);
int asl_unset(aslmsg message, const char *key);
const char *asl_get(aslmsg message, const char *key);
const char *asl_key(aslmsg message, uint32_t index);
int asl_log(aslclient client, aslmsg message, int level, const char *format, ...);
int asl_send(aslclient client, aslmsg message);

static sem_t *gate, *done;
static int work;

static void *worker(void *unused) {
  for (int turn = 0; turn < 3; turn++) {
    sem_wait(gate);
    work++;
    sem_post(done);
  }
  return NULL;
}

static void semaphores(void) {
  sem_t unnamed;
  pthread_t thread;
  int value;
  FAILS(sem_init(&unnamed, 0, 0), ENOSYS);
  FAILS(sem_getvalue(&unnamed, &value), ENOSYS);
  errno = 0;
  CHECK(sem_open("/none", 0) == SEM_FAILED && errno == ENOENT);
  gate = sem_open("/gate", O_CREAT, 0644, 0);
  done = sem_open("/done", O_CREAT | O_EXCL, 0644, 1);
  CHECK(gate != SEM_FAILED && done != SEM_FAILED);
  CHECK(sem_open("/gate", O_CREAT, 0644, 5) == gate);
  CHECK(sem_open("/gate", O_CREAT | O_EXCL, 0644, 5) == SEM_FAILED && errno == EEXIST);
  FAILS(sem_trywait(gate), EAGAIN);
  CHECK(sem_trywait(done) == 0);
  CHECK(pthread_create(&thread, NULL, worker, NULL) == 0);
  for (int turn = 1; turn <= 3; turn++) {
    CHECK(sem_post(gate) == 0);
    CHECK(sem_wait(done) == 0 && work == turn);
  }
  pthread_join(thread, NULL);
  CHECK(sem_unlink("/gate") == 0);
  FAILS(sem_unlink("/gate"), ENOENT);
  CHECK(sem_post(gate) == 0 && sem_trywait(gate) == 0);
  CHECK(sem_close(gate) == 0 && sem_close(gate) == 0);
  FAILS(sem_close(gate), EINVAL);
}

/* The test compares what reaches the log. */
static void logs(void) {
  aslclient client = asl_open("engine", "com.example.engine", 0);
  aslmsg message = asl_new(ASL_TYPE_MSG);
  CHECK(client && message);
  CHECK(asl_set(message, ASL_KEY_SENDER, "loader") == 0);
  CHECK(!strcmp(asl_get(message, ASL_KEY_SENDER), "loader") && !asl_get(message, "Missing"));
  CHECK(!strcmp(asl_key(message, 0), ASL_KEY_SENDER) && !asl_key(message, 1));
  asl_log(client, NULL, ASL_LEVEL_ERR, "%s %d%%", "code", 7);
  asl_log(client, message, ASL_LEVEL_NOTICE, "ready");
  asl_log(client, NULL, ASL_LEVEL_DEBUG, "hidden");
  CHECK(asl_set_filter(client, ASL_FILTER_MASK_UPTO(ASL_LEVEL_DEBUG)) == ASL_FILTER_MASK_UPTO(ASL_LEVEL_NOTICE));
  asl_log(client, NULL, ASL_LEVEL_DEBUG, "shown");
  asl_set(message, ASL_KEY_MSG, "sent");
  asl_set(message, ASL_KEY_LEVEL, "4");
  CHECK(asl_send(client, message) == 0);
  CHECK(asl_unset(message, ASL_KEY_LEVEL) == 0 && !asl_get(message, ASL_KEY_LEVEL));
  asl_free(message);
  asl_close(client);
  openlog("daemon", LOG_PID, LOG_USER);
  errno = ENOENT;
  syslog(LOG_WARNING, "open: %m");
  CHECK(setlogmask(LOG_UPTO(LOG_ERR)) == 0xff);
  syslog(LOG_WARNING, "masked");
  CHECK(setlogmask(0) == LOG_UPTO(LOG_ERR));
  closelog();
}

static void text(void) {
  char buffer[8] = "secrets";
  CHECK(!strcmp(nl_langinfo(CODESET), "US-ASCII"));
  CHECK(!strcmp(nl_langinfo(DAY_1), "Sunday") && !strcmp(nl_langinfo(ABDAY_7), "Sat"));
  CHECK(!strcmp(nl_langinfo(MON_12), "December") && !strcmp(nl_langinfo(ABMON_1), "Jan"));
  CHECK(!strcmp(nl_langinfo(RADIXCHAR), ".") && !strcmp(nl_langinfo(THOUSEP), ""));
  CHECK(!strcmp(nl_langinfo(YESEXPR), "^[yY]") && !strcmp(nl_langinfo(D_T_FMT), "%a %b %e %H:%M:%S %Y"));
  CHECK(!strcmp(nl_langinfo(999), ""));
  CHECK(memset_s(buffer, 4, 'x', 2) == 0 && !strcmp(buffer, "xxcrets"));
  CHECK(memset_s(buffer, 4, 'y', 6) == EOVERFLOW && !strcmp(buffer, "yyyyets"));
  CHECK(memset_s(NULL, 4, 0, 4) == EINVAL);
}

static void numbers(void) {
  struct timeb now;
  time_t seconds = time(NULL);
  CHECK(ftime(&now) == 0 && now.time - seconds < 2 && now.millitm < 1000);
  long first;
  srandom(1);
  first = random();
  srandomdev();
  CHECK(random() != first || random() != first);
  arc4random_stir();
  arc4random_addrandom((unsigned char *)"seed", 4);
  CHECK(arc4random() != arc4random() || arc4random() != arc4random());
}

void checkServices(void) {
  semaphores();
  logs();
  text();
  numbers();
}
