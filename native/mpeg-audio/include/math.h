#pragma once
/* The host's Math object provides these. */
double sin( double value );
double cos( double value );
double log( double value );
double pow( double base, double exponent );
#define sqrt __builtin_sqrt
#define sqrtf __builtin_sqrtf
#define floor __builtin_floor
#define ceil __builtin_ceil
#define fabs __builtin_fabs
#define fabsf __builtin_fabsf
#define lrintf( value ) ( (long)__builtin_rintf( value ) )
