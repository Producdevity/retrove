#pragma once
#include <stddef.h>
typedef struct FILE FILE;
int printf( const char* format, ... );
int fprintf( FILE* file, const char* format, ... );
int snprintf( char* text, size_t size, const char* format, ... );
FILE* fopen( const char* path, const char* mode );
int fclose( FILE* file );
