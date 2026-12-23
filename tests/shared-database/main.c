/* Several connections to one SQLite file, in one thread and in two. A second start of the program
   finds what the first one left. */
#include <fcntl.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <unistd.h>

#include "../c-system/check.h"

typedef struct sqlite3 sqlite3;
typedef struct sqlite3_stmt sqlite3_stmt;
extern int sqlite3_open(const char *, sqlite3 **);
extern int sqlite3_close(sqlite3 *);
extern int sqlite3_exec(sqlite3 *, const char *, int (*)(void *, int, char **, char **), void *, char **);
extern int sqlite3_prepare_v2(sqlite3 *, const char *, int, sqlite3_stmt **, const char **);
extern int sqlite3_step(sqlite3_stmt *);
extern int sqlite3_column_int(sqlite3_stmt *, int);
extern int sqlite3_finalize(sqlite3_stmt *);
extern int sqlite3_busy_timeout(sqlite3 *, int);
extern int sqlite3_busy_handler(sqlite3 *, int (*)(void *, int), void *);
extern int sqlite3_sleep(int);
enum { OK = 0, BUSY = 5, ROW = 100, DONE = 101 };
enum { ROUNDS = 40, HOLD = 60000 };

int failures;
static char path[512], copy[512], moved[512];

static sqlite3 *opened(const char *name) {
  sqlite3 *db = NULL;
  CHECK(sqlite3_open(name, &db) == OK);
  return db;
}
static int run(sqlite3 *db, const char *sql) { return sqlite3_exec(db, sql, NULL, NULL, NULL); }
static int number(sqlite3 *db, const char *sql) {
  sqlite3_stmt *statement = NULL;
  int value = -1;
  if (sqlite3_prepare_v2(db, sql, -1, &statement, NULL) != OK) return -1;
  if (sqlite3_step(statement) == ROW) value = sqlite3_column_int(statement, 0);
  sqlite3_finalize(statement);
  return value;
}
static int rows(sqlite3 *db) { return number(db, "SELECT count(*) FROM s"); }
static double now(void) {
  struct timeval time;
  gettimeofday(&time, NULL);
  return time.tv_sec * 1e6 + time.tv_usec;
}

static void oneThread(void) {
  sqlite3 *first = opened(path), *second = opened(path);
  CHECK(run(first, "CREATE TABLE s (n)") == OK);
  CHECK(run(second, "INSERT INTO s VALUES (1)") == OK);
  CHECK(rows(first) == 1);
  CHECK(run(first, "BEGIN IMMEDIATE; INSERT INTO s VALUES (2)") == OK);
  CHECK(rows(second) == 1);
  CHECK(run(second, "INSERT INTO s VALUES (3)") == BUSY);
  CHECK(run(first, "COMMIT") == OK);
  CHECK(rows(second) == 2);
  CHECK(sqlite3_close(first) == OK);
  CHECK(run(second, "DELETE FROM s") == OK);
  CHECK(sqlite3_close(second) == OK);
}

static volatile int began, waits, handled, slept, released;
static int patient(void *argument, int count) {
  CHECK(argument == (void *)&handled);
  handled = count + 1;
  usleep(1000);
  return 1;
}
static void *other(void *mode) {
  sqlite3 *db = opened(path);
  CHECK(run(db, "INSERT INTO s VALUES (1)") == BUSY);
  if (mode) sqlite3_busy_handler(db, patient, (void *)&handled);
  else sqlite3_busy_timeout(db, 10000);
  began = 1;
  sqlite3_stmt *statement = NULL;
  CHECK(sqlite3_prepare_v2(db, "INSERT INTO s VALUES (1)", -1, &statement, NULL) == OK);
  CHECK(sqlite3_step(statement) == DONE);
  CHECK(released);
  CHECK(sqlite3_finalize(statement) == OK);
  CHECK(sqlite3_close(db) == OK);
  waits = 1;
  return NULL;
}
static void waiting(void) {
  for (long mode = 0; mode < 2; mode++) {
    pthread_t thread;
    sqlite3 *db = opened(path);
    began = waits = released = 0;
    CHECK(run(db, "BEGIN IMMEDIATE; INSERT INTO s VALUES (0)") == OK);
    pthread_create(&thread, NULL, other, (void *)mode);
    while (!began) usleep(500);
    usleep(HOLD);
    CHECK(!waits);
    released = 1;
    CHECK(run(db, "COMMIT") == OK);
    pthread_join(thread, NULL);
    CHECK(waits);
    CHECK(rows(db) == 2 * (mode + 1));
    CHECK(sqlite3_close(db) == OK);
  }
  CHECK(handled > 1);
}

static void *writer(void *unused) {
  sqlite3 *db = opened(path);
  sqlite3_busy_timeout(db, 20000);
  for (int round = 0; round < ROUNDS; round++)
    CHECK(run(db, "BEGIN IMMEDIATE; INSERT INTO s SELECT count(*) FROM s; COMMIT") == OK);
  CHECK(sqlite3_close(db) == OK);
  return unused;
}
static void racing(void) {
  pthread_t threads[2];
  sqlite3 *db = opened(path);
  CHECK(run(db, "DELETE FROM s") == OK);
  for (int index = 0; index < 2; index++) pthread_create(&threads[index], NULL, writer, NULL);
  for (int index = 0; index < 2; index++) pthread_join(threads[index], NULL);
  CHECK(rows(db) == 2 * ROUNDS);
  /* Each saw all the rows before its own. */
  CHECK(number(db, "SELECT count(DISTINCT n) FROM s") == 2 * ROUNDS);
  CHECK(sqlite3_close(db) == OK);
}

static void *sleeper(void *unused) {
  double from = now();
  sqlite3_sleep(HOLD / 1000);
  CHECK(now() - from >= HOLD - 2000);
  slept = 1;
  return unused;
}
static void sleeping(void) {
  pthread_t thread;
  int turns = 0;
  pthread_create(&thread, NULL, sleeper, NULL);
  for (; !slept; turns++) usleep(1000);
  CHECK(turns > 3);
  pthread_join(thread, NULL);
}

/* The app's own file functions beside SQLite. */
static void files(void) {
  char buffer[4096];
  ssize_t length;
  int from = open(path, O_RDONLY), to = open(copy, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  while ((length = read(from, buffer, sizeof buffer)) > 0) CHECK(write(to, buffer, length) == length);
  close(from);
  close(to);
  sqlite3 *db = opened(copy);
  CHECK(rows(db) == 2 * ROUNDS);
  CHECK(rename(copy, moved) == 0);
  CHECK(run(db, "INSERT INTO s VALUES (0)") == OK);
  CHECK(access(copy, F_OK) != 0);
  sqlite3 *again = opened(moved);
  CHECK(rows(again) == 2 * ROUNDS + 1);
  CHECK(unlink(moved) == 0);
  CHECK(run(again, "INSERT INTO s VALUES (0)") == OK);
  CHECK(rows(db) == 2 * ROUNDS + 2);
  sqlite3_close(db);
  sqlite3_close(again);
  CHECK(access(moved, F_OK) != 0);
}

int main(void) {
  snprintf(path, sizeof path, "%s/Documents/shared.db", getenv("HOME"));
  snprintf(copy, sizeof copy, "%s/Documents/copy.db", getenv("HOME"));
  snprintf(moved, sizeof moved, "%s/Documents/moved.db", getenv("HOME"));
  if (access(path, F_OK) == 0) {
    sqlite3 *db = opened(path);
    CHECK(rows(db) == 2 * ROUNDS);
    CHECK(sqlite3_close(db) == OK);
    CHECK(unlink(path) == 0);
    printf("found\n");
    return failures;
  }
  oneThread();
  waiting();
  racing();
  sleeping();
  files();
  return failures;
}
