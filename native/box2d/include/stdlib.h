#pragma once
#include <stddef.h>
void* aligned_alloc( size_t alignment, size_t size );
void free( void* memory );
void qsort( void* items, size_t count, size_t size, int ( *compare )( const void*, const void* ) );
