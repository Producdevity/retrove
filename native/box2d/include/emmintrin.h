/* The SSE2 operations Box2D uses, as WebAssembly SIMD. */
#pragma once
#include <wasm_simd128.h>

typedef v128_t __m128;
#define _MM_SHUFFLE( w, z, y, x ) ( ( ( w ) << 6 ) | ( ( z ) << 4 ) | ( ( y ) << 2 ) | ( x ) )
#define _mm_shuffle_ps( a, b, mask )                                                                                             \
	wasm_i32x4_shuffle( a, b, ( mask ) & 3, ( ( mask ) >> 2 ) & 3, ( ( ( mask ) >> 4 ) & 3 ) + 4, ( ( ( mask ) >> 6 ) & 3 ) + 4 )
#define _mm_pause() ( (void)0 )
#define _mm_add_ps wasm_f32x4_add
#define _mm_sub_ps wasm_f32x4_sub
#define _mm_mul_ps wasm_f32x4_mul
#define _mm_and_ps wasm_v128_and
#define _mm_or_ps wasm_v128_or
#define _mm_xor_ps wasm_v128_xor
#define _mm_andnot_ps( a, b ) wasm_v128_andnot( b, a )
#define _mm_cmpeq_ps wasm_f32x4_eq
#define _mm_cmpgt_ps wasm_f32x4_gt
#define _mm_min_ps( a, b ) wasm_f32x4_pmin( b, a )
#define _mm_max_ps( a, b ) wasm_f32x4_pmax( b, a )
#define _mm_load_ps wasm_v128_load
#define _mm_store_ps wasm_v128_store
#define _mm_set1_ps wasm_f32x4_splat
#define _mm_setr_ps wasm_f32x4_make
#define _mm_setzero_ps() wasm_f32x4_const_splat( 0 )
#define _mm_movemask_ps wasm_i32x4_bitmask
#define _mm_unpacklo_ps( a, b ) wasm_i32x4_shuffle( a, b, 0, 4, 1, 5 )
#define _mm_unpackhi_ps( a, b ) wasm_i32x4_shuffle( a, b, 2, 6, 3, 7 )
