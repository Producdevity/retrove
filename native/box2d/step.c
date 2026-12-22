// The one call of a frame: takes the host's changes, simulates, and returns what moved and touched.
#include "glue.h"

#define SUBSTEPS_PER_UNIT 2
#define UNITS_PER_STEP 2
#define WAKE_REACH 0.05f

enum Change
{
	changedPlace = 1,
	changedVelocity = 2,
	changedForce = 4,
	fellAsleep = 8,
	wokeUp = 16,
};

// What the host changed about a body since the last frame.
typedef struct Input
{
	int32_t slot;
	uint32_t changes;
	b2Transform place;
	b2Vec2 velocity;
	float spin;
	b2Vec2 force;
	float torque;
} Input;

static bool wakeOwner( b2ShapeId shape, void* context )
{
	(void)context;
	b2Body_SetAwake( b2Shape_GetBody( shape ), true );
	return true;
}

// Box2D leaves sleeping bodies asleep when a static body is moved away from below them or into them.
static void wakeNear( const Body* body )
{
	b2AABB box = b2Body_ComputeAABB( body->id );
	b2Vec2 reach = { WAKE_REACH, WAKE_REACH };
	box.lowerBound = b2Sub( box.lowerBound, reach );
	box.upperBound = b2Add( box.upperBound, reach );
	b2World_OverlapAABB( b2Body_GetWorld( body->id ), box, b2DefaultQueryFilter(), wakeOwner, NULL );
}

static void applyChanges( World* world, const Input* input )
{
	Body* body = world->bodies[input->slot];
	if ( input->changes & changedPlace )
	{
		wakeNear( body );
		b2Body_SetTransform( body->id, input->place.p, input->place.q );
		wakeNear( body );
	}
	if ( input->changes & changedVelocity )
	{
		b2Body_SetLinearVelocity( body->id, input->velocity );
		b2Body_SetAngularVelocity( body->id, input->spin );
	}
	if ( input->changes & ( changedPlace | wokeUp ) )
	{
		b2Body_SetAwake( body->id, true );
	}
	if ( input->changes & fellAsleep )
	{
		b2Body_SetAwake( body->id, false );
	}
}

static void applyForces( World* world, const Input* inputs, int count )
{
	for ( int i = 0; i < count; ++i )
	{
		if ( inputs[i].changes & changedForce )
		{
			b2BodyId id = world->bodies[inputs[i].slot]->id;
			b2Body_ApplyForceToCenter( id, inputs[i].force, true );
			b2Body_ApplyTorque( id, inputs[i].torque, true );
		}
	}
}

static void markMoved( const World* world )
{
	b2BodyEvents events = b2World_GetBodyEvents( world->id );
	for ( int i = 0; i < events.moveCount; ++i )
	{
		Body* body = events.moveEvents[i].userData;
		body->moved = true;
	}
}

static int collectMoved( World* world )
{
	int count = 0;
	for ( int i = 0; i < world->bodyCapacity; ++i )
	{
		Body* body = world->bodies[i];
		if ( body == NULL || body->moved == false )
		{
			continue;
		}
		body->moved = false;
		b2Transform place = b2Body_GetTransform( body->id );
		b2Vec2 velocity = b2Body_GetLinearVelocity( body->id );
		pushInt( &g_output, body->slot );
		pushInt( &g_output, b2Body_IsAwake( body->id ) );
		pushFloat( &g_output, place.p.x );
		pushFloat( &g_output, place.p.y );
		pushFloat( &g_output, place.q.c );
		pushFloat( &g_output, place.q.s );
		pushFloat( &g_output, velocity.x );
		pushFloat( &g_output, velocity.y );
		pushFloat( &g_output, b2Body_GetAngularVelocity( body->id ) );
		count += 1;
	}
	return count;
}

// Bodies that rest would not notice a new gravity.
static void setGravity( World* world, b2Vec2 gravity )
{
	if ( gravity.x == world->gravity.x && gravity.y == world->gravity.y )
	{
		return;
	}
	world->gravity = gravity;
	b2World_SetGravity( world->id, gravity );
	for ( int i = 0; i < world->bodyCapacity; ++i )
	{
		if ( world->bodies[i] != NULL )
		{
			b2Body_SetAwake( world->bodies[i]->id, true );
		}
	}
}

// Simulates `units` spans of `seconds`. The output holds the numbers of touches and of moved
// bodies, then the touches in order and the bodies. Without units only the changes are taken.
EXPORT( step ) void step( World* world, int inputCount, int units, float seconds, float gravityX, float gravityY )
{
	const Input* inputs = (const Input*)g_input.data;
	g_output.count = 0;
	pushInt( &g_output, 0 );
	pushInt( &g_output, 0 );
	setGravity( world, (b2Vec2){ gravityX, gravityY } );
	for ( int i = 0; i < inputCount; ++i )
	{
		applyChanges( world, inputs + i );
	}
	int touches = 0;
	while ( units > 0 )
	{
		int taken = units < UNITS_PER_STEP ? units : UNITS_PER_STEP;
		applyForces( world, inputs, inputCount );
		b2World_Step( world->id, seconds * (float)taken, SUBSTEPS_PER_UNIT * taken );
		touches += collectTouches( world );
		markMoved( world );
		units -= taken;
	}
	int moved = collectMoved( world );
	g_output.data[0].i = touches;
	g_output.data[1].i = moved;
}
