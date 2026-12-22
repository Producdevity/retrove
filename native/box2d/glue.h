#pragma once
#include "box2d/box2d.h"

#include <stddef.h>
#include <stdint.h>

// How often every contact is solved in each pass of the solver.
#define CONTACT_ROUNDS 3

#define EXPORT( name ) __attribute__( ( export_name( #name ) ) )

// One word of the buffers that the host shares with this module.
typedef union Word
{
	int32_t i;
	float f;
} Word;

typedef struct Words
{
	Word* data;
	int count;
	int capacity;
} Words;

void reserveWords( Words* words, int capacity );
void pushInt( Words* words, int32_t value );
void pushFloat( Words* words, float value );

// A body of the host. Its shapes point back to it.
typedef struct Body
{
	b2BodyId id;
	int slot;
	uint32_t category;
	uint32_t collision;
	uint32_t contact;
	bool moved;
	b2ChainId* chains;
	int chainCount;
} Body;

// Two shapes that Box2D takes for touching while there is still a gap between them.
typedef struct Pair
{
	b2ShapeId a;
	b2ShapeId b;
} Pair;

typedef struct World
{
	b2WorldId id;
	Body** bodies;
	int bodyCapacity;
	b2JointId* joints;
	int jointCapacity;
	Pair* pending;
	int pendingCount;
	int pendingCapacity;
	b2Vec2 gravity;
} World;

extern Words g_input;
extern Words g_output;

void installFilters( b2WorldId world );
Body* bodyOfShape( b2ShapeId shape );
void refilter( b2ShapeId shape );
int collectTouches( World* world );
