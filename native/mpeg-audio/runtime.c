/* The parts of the C library the decoders call. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define PAGE_BYTES 65536
#define ALIGNMENT 16

/* A block of memory. The free ones form a list. */
typedef struct Block
{
	size_t size;
	struct Block* next;
} __attribute__( ( aligned( ALIGNMENT ) ) ) Block;

extern unsigned char __heap_base;
static Block* s_free;
static uintptr_t s_end;

static Block* take_free( size_t size )
{
	for ( Block** link = &s_free; *link; link = &( *link )->next )
	{
		Block* block = *link;
		if ( block->size < size )
			continue;
		*link = block->next;
		return block;
	}
	return NULL;
}

void* malloc( size_t size )
{
	size = ( size + ALIGNMENT - 1 ) & ~(size_t)( ALIGNMENT - 1 );
	Block* block = take_free( size );
	if ( block )
		return block + 1;
	if ( !s_end )
		s_end = ( (uintptr_t)&__heap_base + ALIGNMENT - 1 ) & ~(uintptr_t)( ALIGNMENT - 1 );
	uintptr_t end = s_end + sizeof( Block ) + size;
	size_t pages = ( end + PAGE_BYTES - 1 ) / PAGE_BYTES, present = __builtin_wasm_memory_size( 0 );
	if ( pages > present && __builtin_wasm_memory_grow( 0, pages - present ) == (size_t)-1 )
		return NULL;
	block = (Block*)s_end;
	block->size = size;
	s_end = end;
	return block + 1;
}

void* calloc( size_t count, size_t size )
{
	void* memory = malloc( count * size );
	if ( memory )
		memset( memory, 0, count * size );
	return memory;
}

void free( void* memory )
{
	if ( !memory )
		return;
	Block* block = (Block*)memory - 1;
	block->next = s_free;
	s_free = block;
}

int memcmp( const void* first, const void* second, size_t size )
{
	const unsigned char *a = first, *b = second;
	for ( size_t i = 0; i < size; ++i )
		if ( a[i] != b[i] )
			return a[i] - b[i];
	return 0;
}

/* An insertion sort: the decoders sort a few dozen bytes. */
void qsort( void* items, size_t count, size_t size, int ( *compare )( const void*, const void* ) )
{
	unsigned char* bytes = items;
	for ( size_t i = 1; i < count; ++i )
		for ( unsigned char* at = bytes + i * size; at > bytes && compare( at - size, at ) > 0; at -= size )
			for ( size_t j = 0; j < size; ++j )
			{
				unsigned char byte = at[j];
				at[j] = at[j - size];
				at[j - size] = byte;
			}
}
