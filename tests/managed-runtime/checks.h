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

/* thread_act calls whose header declarations iOS leaves out of some SDKs. */
kern_return_t thread_suspend(thread_act_t thread);
kern_return_t thread_resume(thread_act_t thread);

/* Waits until another thread stores a non-zero value. */
void awaitFlag(volatile int *flag);
