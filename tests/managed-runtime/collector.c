/*
 * A conservative mark-sweep collector that stops the world as Boehm's does on Darwin: it lists the
 * task's threads, suspends each, scans its registers and its stack from sp up, and resumes them.
 */
#include <mach/thread_status.h>
#include <setjmp.h>
#include <stdlib.h>
#include <unistd.h>

#include "checks.h"

#define CELLS 8192
#define WORDS 8
#define DEAD 0xdeaddeadu
#define THREADS 4
#define ROUNDS 60
#define LENGTH 24

typedef struct Cell {
  struct Cell *next;
  unsigned owner, number, check;
  unsigned rest[WORDS - 4];
} Cell;

static Cell *heap;
static unsigned char used[CELLS], marked[CELLS];
static unsigned cursor, collections, freed;
static pthread_mutex_t heapLock = PTHREAD_MUTEX_INITIALIZER;
static Cell *work[CELLS];
static unsigned pending;
static volatile int broken;

static void mark(unsigned word) {
  unsigned offset = word - (unsigned)heap;
  if (offset >= CELLS * sizeof(Cell)) return;
  unsigned index = offset / sizeof(Cell);
  if (!used[index] || marked[index]) return;
  marked[index] = 1;
  work[pending++] = &heap[index];
}
static void scan(const unsigned *from, const unsigned *to) {
  for (; from < to; from++) mark(*from);
  while (pending) {
    Cell *cell = work[--pending];
    for (unsigned word = 0; word < WORDS; word++) mark(((unsigned *)cell)[word]);
  }
}
static unsigned *stackTop(thread_act_t thread) {
  return pthread_get_stackaddr_np(pthread_from_mach_thread_np(thread));
}

__attribute__((noinline)) static void collect(void) {
  thread_act_t self = mach_thread_self();
  thread_act_array_t threads;
  mach_msg_type_number_t count;
  if (task_threads(mach_task_self(), &threads, &count)) abort();
  for (unsigned n = 0; n < count; n++)
    if (threads[n] != self && thread_suspend(threads[n])) threads[n] = MACH_PORT_NULL;
  memset(marked, 0, sizeof marked);
  for (unsigned n = 0; n < count; n++) {
    arm_thread_state_t state;
    mach_msg_type_number_t words = ARM_THREAD_STATE_COUNT;
    if (threads[n] == MACH_PORT_NULL) continue;
    if (threads[n] == self) {
      jmp_buf registers;
      setjmp(registers);
      scan((unsigned *)registers, (unsigned *)(registers + 1));
      scan(__builtin_frame_address(0), stackTop(self));
      continue;
    }
    if (thread_get_state(threads[n], ARM_THREAD_STATE, (thread_state_t)&state, &words)) abort();
    scan(state.__r, state.__r + 13);
    scan(&state.__lr, &state.__lr + 1);
    scan((unsigned *)state.__sp, stackTop(threads[n]));
  }
  for (unsigned index = 0; index < CELLS; index++)
    if (used[index] && !marked[index]) {
      for (unsigned word = 0; word < WORDS; word++) ((unsigned *)&heap[index])[word] = DEAD;
      used[index] = 0;
      freed++;
    }
  for (unsigned n = 0; n < count; n++) {
    if (threads[n] != self && threads[n] != MACH_PORT_NULL && thread_resume(threads[n])) abort();
    mach_port_deallocate(mach_task_self(), threads[n]);
  }
  vm_deallocate(mach_task_self(), (vm_address_t)threads, count * sizeof *threads);
  collections++;
}

__attribute__((noinline)) static Cell *allocate(unsigned owner, unsigned number, Cell *next) {
  pthread_mutex_lock(&heapLock);
  for (int pass = 0; pass < 2; pass++) {
    for (unsigned tried = 0; tried < CELLS; tried++) {
      unsigned index = cursor++ % CELLS;
      if (used[index]) continue;
      Cell *cell = &heap[index];
      used[index] = 1;
      cell->next = next;
      cell->owner = owner;
      cell->number = number;
      cell->check = owner * 31 + number;
      pthread_mutex_unlock(&heapLock);
      return cell;
    }
    collect();
  }
  abort();
}

/* Builds lists that only this thread's registers and stack know, and checks them again and again. */
static void *mutate(void *argument) {
  unsigned owner = (unsigned)argument;
  for (unsigned round = 0; round < ROUNDS; round++) {
    Cell *list = NULL;
    for (unsigned number = 0; number < LENGTH; number++) {
      list = allocate(owner, number, list);
      for (unsigned litter = 0; litter < 12; litter++) allocate(owner, ~litter, NULL);
      if (number == LENGTH / 2 && round % 8 == owner % 8) usleep(300);
    }
    unsigned number = LENGTH;
    for (Cell *cell = list; cell; cell = cell->next)
      if (cell->owner != owner || cell->number != --number || cell->check != owner * 31 + number) {
        broken = 1;
        break;
      }
    if (number) broken = 1;
  }
  return NULL;
}

/* Keeps one cell in r8 alone, where nothing but thread_get_state can find it. */
__attribute__((naked, noinline, target("arm"))) static void keep(unsigned hidden, volatile int *held) {
  __asm__("push {r4-r8, lr}\n mvn r8, r0\n mov r0, #0\n mov r2, #1\n str r2, [r1]\n"
          "1: ldr r2, [r1, #4]\n cmp r2, #0\n beq 1b\n"
          "ldr r0, [r8, #12]\n str r0, [r1, #8]\n mov r8, #0\n pop {r4-r8, pc}\n");
}
static volatile int held[3];
static void *hold(void *argument) {
  keep(~(unsigned)allocate(9, 9, NULL), held);
  return NULL;
}

void checkCollector(void) {
  pthread_t threads[THREADS], holder;
  vm_address_t memory = 0;
  CHECK(vm_allocate(mach_task_self(), &memory, CELLS * sizeof(Cell), VM_FLAGS_ANYWHERE) == KERN_SUCCESS);
  heap = (Cell *)memory;
  CHECK(pthread_create(&holder, NULL, hold, NULL) == 0);
  awaitFlag(&held[0]);
  for (unsigned n = 0; n < THREADS; n++) CHECK(pthread_create(&threads[n], NULL, mutate, (void *)(n + 1)) == 0);
  mutate((void *)8);
  for (unsigned n = 0; n < THREADS; n++) CHECK(pthread_join(threads[n], NULL) == 0);
  CHECK(!broken);
  CHECK(collections > 5 && freed > CELLS);
  held[1] = 1;
  CHECK(pthread_join(holder, NULL) == 0);
  CHECK(held[2] == 9 * 31 + 9);
  CHECK(vm_deallocate(mach_task_self(), memory, CELLS * sizeof(Cell)) == KERN_SUCCESS);
}
