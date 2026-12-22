// SpriteKit's collision rules, which Box2D's own filters cannot express: a body's collision mask
// decides whether that body is affected, and contacts are reported for bodies that pass through
// each other.
#include "glue.h"

#include "body.h"
#include "constants.h"
#include "constraint_graph.h"
#include "contact.h"
#include "shape.h"
#include "solver.h"
#include "world.h"

// True while Box2D solves, when it asks the filter only about continuous collision.
static bool s_solving;

static bool affects( const Body* body, const Body* other )
{
	return ( body->collision & other->category ) != 0;
}

static bool reports( const Body* a, const Body* b )
{
	return ( a->contact & b->category ) != 0 || ( b->contact & a->category ) != 0;
}

Body* bodyOfShape( b2ShapeId shape )
{
	return b2Shape_GetUserData( shape );
}

// Box2D's own accessors refuse a world that is being simulated, which it is during callbacks.
static const Body* bodyDuringStep( b2ShapeId shape )
{
	return b2GetWorld( shape.world0 )->shapes.data[shape.index1 - 1].userData;
}

static bool filterPair( b2ShapeId shapeA, b2ShapeId shapeB, void* context )
{
	(void)context;
	const Body *a = bodyDuringStep( shapeA ), *b = bodyDuringStep( shapeB );
	if ( s_solving )
	{
		// Box2D passes the fast body second. It stops at the other one only when that affects it.
		return affects( b, a );
	}
	return affects( a, b ) || affects( b, a ) || reports( a, b );
}

// Contact points exist slightly before shapes touch, which only a collision can use.
static bool beforeSolve( b2ShapeId shapeA, b2ShapeId shapeB, b2Manifold* manifold, void* context )
{
	(void)context;
	const Body *a = bodyDuringStep( shapeA ), *b = bodyDuringStep( shapeB );
	if ( affects( a, b ) || affects( b, a ) )
	{
		return true;
	}
	for ( int i = 0; i < manifold->pointCount; ++i )
	{
		if ( manifold->points[i].separation <= B2_LINEAR_SLOP )
		{
			return true;
		}
	}
	return false;
}

void installFilters( b2WorldId world )
{
	b2World_SetCustomFilterCallback( world, filterPair, NULL );
	b2World_SetPreSolveCallback( world, beforeSolve, NULL );
}

// Makes Box2D ask the filter again about everything a shape is near.
void refilter( b2ShapeId shape )
{
	b2Filter filter = b2Shape_GetFilter( shape );
	filter.categoryBits ^= 2;
	b2Shape_SetFilter( shape, filter );
}

// Gives the bodies of a contact that must not feel it an infinite mass there.
static void limitContact( const b2World* world, b2ContactSim* contact )
{
	const Body* a = world->shapes.data[contact->shapeIdA].userData;
	const Body* b = world->shapes.data[contact->shapeIdB].userData;
	if ( affects( a, b ) == false )
	{
		contact->invMassA = 0.0f;
		contact->invIA = 0.0f;
	}
	if ( affects( b, a ) == false )
	{
		contact->invMassB = 0.0f;
		contact->invIB = 0.0f;
	}
}

// The linker sends Box2D's call of b2Solve here, after contacts were found and before they are solved.
void __real_b2Solve( b2World* world, b2StepContext* context );
void __wrap_b2Solve( b2World* world, b2StepContext* context )
{
	for ( int color = 0; color < B2_GRAPH_COLOR_COUNT; ++color )
	{
		b2ContactSimArray* contacts = &world->constraintGraph.colors[color].contactSims;
		for ( int i = 0; i < contacts->count; ++i )
		{
			limitContact( world, contacts->data + i );
		}
	}
	s_solving = true;
	__real_b2Solve( world, context );
	s_solving = false;
}
