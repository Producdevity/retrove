// The few C library functions Box2D needs in a bare WebAssembly module.
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define PAGE_BYTES 65536
#define HEADER_BYTES 32
#define SMALLEST_CLASS 6
#define CLASS_COUNT 32

// A freed block, linked into the list of its power-of-two size.
typedef struct Block
{
	struct Block* next;
	uint32_t sizeClass;
} Block;

extern unsigned char __heap_base;
static uintptr_t s_top;
static Block* s_free[CLASS_COUNT];

static Block* takeNew( uint32_t bytes )
{
	if ( s_top == 0 )
	{
		s_top = ( (uintptr_t)&__heap_base + HEADER_BYTES - 1 ) & ~(uintptr_t)( HEADER_BYTES - 1 );
	}
	uintptr_t end = s_top + bytes;
	uintptr_t limit = (uintptr_t)__builtin_wasm_memory_size( 0 ) * PAGE_BYTES;
	if ( end > limit && __builtin_wasm_memory_grow( 0, ( end - limit + PAGE_BYTES - 1 ) / PAGE_BYTES ) == (size_t)-1 )
	{
		__builtin_trap();
	}
	Block* block = (Block*)s_top;
	s_top = end;
	return block;
}

// Every block starts 32 bytes after its header, which is the alignment Box2D asks for.
void* aligned_alloc( size_t alignment, size_t size )
{
	(void)alignment;
	uint32_t sizeClass = SMALLEST_CLASS;
	while ( ( (size_t)1 << sizeClass ) < size + HEADER_BYTES )
	{
		sizeClass += 1;
	}
	Block* block = s_free[sizeClass];
	if ( block != NULL )
	{
		s_free[sizeClass] = block->next;
	}
	else
	{
		block = takeNew( 1u << sizeClass );
	}
	block->sizeClass = sizeClass;
	return (unsigned char*)block + HEADER_BYTES;
}

void free( void* memory )
{
	if ( memory == NULL )
	{
		return;
	}
	Block* block = (Block*)( (unsigned char*)memory - HEADER_BYTES );
	block->next = s_free[block->sizeClass];
	s_free[block->sizeClass] = block;
}

int memcmp( const void* first, const void* second, size_t size )
{
	const unsigned char *a = first, *b = second;
	for ( size_t i = 0; i < size; ++i )
	{
		if ( a[i] != b[i] )
		{
			return a[i] - b[i];
		}
	}
	return 0;
}

char* strncpy( char* target, const char* source, size_t size )
{
	size_t i = 0;
	for ( ; i < size && source[i] != 0; ++i )
	{
		target[i] = source[i];
	}
	for ( ; i < size; ++i )
	{
		target[i] = 0;
	}
	return target;
}

float remainderf( float value, float divisor )
{
	return value - divisor * __builtin_rintf( value / divisor );
}

// Only sensors sort, and the host creates none, so the simplest sort is enough.
void qsort( void* items, size_t count, size_t size, int ( *compare )( const void*, const void* ) )
{
	unsigned char* bytes = items;
	for ( size_t i = 1; i < count; ++i )
	{
		for ( size_t j = i * size; j > 0 && compare( bytes + j - size, bytes + j ) > 0; j -= size )
		{
			for ( size_t k = j; k < j + size; ++k )
			{
				unsigned char swapped = bytes[k];
				bytes[k] = bytes[k - size];
				bytes[k - size] = swapped;
			}
		}
	}
}
