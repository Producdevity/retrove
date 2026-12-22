#pragma once
struct timespec
{
	long long tv_sec;
	long tv_nsec;
};
#define CLOCK_MONOTONIC 1
/* The clock only feeds the profiler, which nothing reads. */
static inline int clock_gettime( int clock, struct timespec* time )
{
	(void)clock;
	time->tv_sec = 0;
	time->tv_nsec = 0;
	return 0;
}
