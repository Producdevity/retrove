/* The programs' shared checks, and what each file adds to them. */
#pragma once
#include <mach/mach.h>
#include <pthread.h>

#include "../c-system/check.h"

void checkSuspension(void);
void checkCollector(void);
void checkSignals(void);
void checkFaults(void);
void checkSystem(void);
void checkMessages(void);
void checkTiming(void);
void checkStacks(void);
void checkConditional(void);
void checkCallbacks(void);
void checkPausing(void);
void checkExits(void);
void checkArrivals(void);

/* thread_act calls whose header declarations iOS leaves out of some SDKs. */
kern_return_t thread_suspend(thread_act_t thread);
kern_return_t thread_resume(thread_act_t thread);

/* Microseconds for a thread to get from its last sign of life into a call that waits, on a busy computer too. */
#define SETTLE 50000
/* Waits until another thread stores a non-zero value. */
void awaitFlag(volatile int *flag);
