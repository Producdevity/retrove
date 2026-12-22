// Reports which shapes began and ended to touch. Box2D's own events come as soon as a contact may
// matter in the next step, up to two centimetres early.
#include "glue.h"

#include "constants.h"

#include <stdlib.h>
#include <string.h>

static bool isPair( const b2ContactData* contact, b2ShapeId a, b2ShapeId b )
{
	return ( B2_ID_EQUALS( contact->shapeIdA, a ) && B2_ID_EQUALS( contact->shapeIdB, b ) ) ||
		   ( B2_ID_EQUALS( contact->shapeIdA, b ) && B2_ID_EQUALS( contact->shapeIdB, a ) );
}

static bool findContact( b2ShapeId a, b2ShapeId b, b2ContactData* found )
{
	int capacityA = b2Shape_GetContactCapacity( a ), capacityB = b2Shape_GetContactCapacity( b );
	b2ShapeId fewer = capacityA < capacityB ? a : b;
	int capacity = capacityA < capacityB ? capacityA : capacityB;
	if ( capacity == 0 )
	{
		return false;
	}
	b2ContactData* contacts = aligned_alloc( 32, (size_t)capacity * sizeof( b2ContactData ) );
	int count = b2Shape_GetContactData( fewer, contacts, capacity );
	bool isFound = false;
	for ( int i = 0; i < count && isFound == false; ++i )
	{
		if ( isPair( contacts + i, a, b ) )
		{
			*found = contacts[i];
			isFound = true;
		}
	}
	free( contacts );
	return isFound;
}

// The impulse that a point passed on in the step. Box2D's total counts what its solver applied
// again in every round of its two passes, and leaves out the bounce that follows for fast bodies.
static float impulseOf( const b2ManifoldPoint* point, float bounce, float threshold )
{
	float bounced = point->normalVelocity < -threshold ? bounce : 0.0f;
	return point->totalNormalImpulse * ( 1.0f + bounced ) / ( 2.0f * CONTACT_ROUNDS );
}

static void pushTouch( bool begins, b2ShapeId a, b2ShapeId b, b2Vec2 point, b2Vec2 normal, float impulse )
{
	pushInt( &g_output, begins );
	pushInt( &g_output, bodyOfShape( a )->slot );
	pushInt( &g_output, bodyOfShape( b )->slot );
	pushFloat( &g_output, point.x );
	pushFloat( &g_output, point.y );
	pushFloat( &g_output, normal.x );
	pushFloat( &g_output, normal.y );
	pushFloat( &g_output, impulse );
}

// Reports two shapes that have met, unless there is still a gap between them.
static bool pushBegin( const World* world, Pair pair )
{
	b2ContactData contact;
	if ( findContact( pair.a, pair.b, &contact ) == false )
	{
		return false;
	}
	bool met = false;
	float bounce = b2MaxFloat( b2Shape_GetRestitution( pair.a ), b2Shape_GetRestitution( pair.b ) );
	float threshold = b2World_GetRestitutionThreshold( world->id );
	for ( int i = 0; i < contact.manifold.pointCount; ++i )
	{
		const b2ManifoldPoint* at = contact.manifold.points + i;
		met = met || at->totalNormalImpulse > 0.0f || at->separation <= B2_LINEAR_SLOP;
	}
	if ( met )
	{
		// SpriteKit tells about one point, also when two flat sides meet.
		const b2ManifoldPoint* first = contact.manifold.points;
		float impulse = impulseOf( first, bounce, threshold );
		pushTouch( true, contact.shapeIdA, contact.shapeIdB, first->point, contact.manifold.normal, impulse );
	}
	return met;
}

static void addPending( World* world, Pair pair )
{
	if ( world->pendingCount == world->pendingCapacity )
	{
		int capacity = world->pendingCapacity == 0 ? 32 : world->pendingCapacity * 2;
		Pair* pending = aligned_alloc( 32, (size_t)capacity * sizeof( Pair ) );
		if ( world->pending != NULL )
		{
			memcpy( pending, world->pending, (size_t)world->pendingCount * sizeof( Pair ) );
		}
		free( world->pending );
		world->pending = pending;
		world->pendingCapacity = capacity;
	}
	world->pending[world->pendingCount++] = pair;
}

static bool dropPending( World* world, Pair pair )
{
	for ( int i = 0; i < world->pendingCount; ++i )
	{
		if ( B2_ID_EQUALS( world->pending[i].a, pair.a ) && B2_ID_EQUALS( world->pending[i].b, pair.b ) )
		{
			world->pending[i] = world->pending[--world->pendingCount];
			return true;
		}
	}
	return false;
}

// The host already knows what happened to the shapes it removed.
static bool exists( Pair pair )
{
	return b2Shape_IsValid( pair.a ) && b2Shape_IsValid( pair.b );
}

// Appends the touches of the last step to the output, ends first, and returns their number.
int collectTouches( World* world )
{
	b2ContactEvents events = b2World_GetContactEvents( world->id );
	int count = 0;
	for ( int i = 0; i < events.endCount; ++i )
	{
		Pair pair = { events.endEvents[i].shapeIdA, events.endEvents[i].shapeIdB };
		if ( dropPending( world, pair ) == false && exists( pair ) )
		{
			pushTouch( false, pair.a, pair.b, b2Vec2_zero, b2Vec2_zero, 0.0f );
			count += 1;
		}
	}
	for ( int i = world->pendingCount - 1; i >= 0; --i )
	{
		Pair pair = world->pending[i];
		bool begins = exists( pair ) && pushBegin( world, pair );
		if ( begins || exists( pair ) == false )
		{
			world->pending[i] = world->pending[--world->pendingCount];
			count += begins;
		}
	}
	for ( int i = 0; i < events.beginCount; ++i )
	{
		Pair pair = { events.beginEvents[i].shapeIdA, events.beginEvents[i].shapeIdB };
		if ( pushBegin( world, pair ) )
		{
			count += 1;
		}
		else
		{
			addPending( world, pair );
		}
	}
	return count;
}
