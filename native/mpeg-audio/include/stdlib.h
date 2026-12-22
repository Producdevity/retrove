#pragma once
#include <stddef.h>
void* malloc( size_t size );
void* calloc( size_t count, size_t size );
void free( void* memory );
void qsort( void* items, size_t count, size_t size, int ( *compare )( const void*, const void* ) );
#define abs __builtin_abs
