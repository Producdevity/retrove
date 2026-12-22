#pragma once
#include <stddef.h>
#define memcpy __builtin_memcpy
#define memmove __builtin_memmove
#define memset __builtin_memset
int memcmp( const void* first, const void* second, size_t size );
char* strncpy( char* target, const char* source, size_t size );
