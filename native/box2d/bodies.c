// Worlds, bodies and shapes. All lengths are in metres.
#include "glue.h"

#include <stdlib.h>
#include <string.h>

#define MAXIMUM_SPEED 240.0f
#define SLEEP_SPEED 0.01f
#define SLOWEST_BOUNCE 0.1f

Words g_input;
Words g_output;

void reserveWords( Words* words, int capacity )
{
	if ( capacity <= words->capacity )
	{
		return;
	}
	int grown = words->capacity * 2 > capacity ? words->capacity * 2 : capacity;
	Word* data = aligned_alloc( 32, (size_t)grown * sizeof( Word ) );
	if ( words->count > 0 )
	{
		memcpy( data, words->data, (size_t)words->count * sizeof( Word ) );
	}
	free( words->data );
	words->data = data;
	words->capacity = grown;
}

void pushInt( Words* words, int32_t value )
{
	reserveWords( words, words->count + 1 );
	words->data[words->count++].i = value;
}

void pushFloat( Words* words, float value )
{
	reserveWords( words, words->count + 1 );
	words->data[words->count++].f = value;
}

EXPORT( input ) Word* inputBuffer( int words )
{
	reserveWords( &g_input, words );
	return g_input.data;
}
EXPORT( output ) Word* outputBuffer( void )
{
	return g_output.data;
}

EXPORT( createWorld ) World* createWorld( void )
{
	b2WorldDef definition = b2DefaultWorldDef();
	definition.maximumLinearSpeed = MAXIMUM_SPEED;
	definition.gravity = b2Vec2_zero;
	definition.restitutionThreshold = SLOWEST_BOUNCE;
	World* world = aligned_alloc( 32, sizeof( World ) );
	memset( world, 0, sizeof( World ) );
	world->id = b2CreateWorld( &definition );
	installFilters( world->id );
	return world;
}

static void freeBody( World* world, Body* body )
{
	world->bodies[body->slot] = NULL;
	free( body->chains );
	free( body );
}

EXPORT( destroyWorld ) void destroyWorld( World* world )
{
	b2DestroyWorld( world->id );
	for ( int i = 0; i < world->bodyCapacity; ++i )
	{
		if ( world->bodies[i] != NULL )
		{
			freeBody( world, world->bodies[i] );
		}
	}
	free( world->bodies );
	free( world->joints );
	free( world->pending );
	free( world );
}

static void reserveBodies( World* world, int slot )
{
	if ( slot < world->bodyCapacity )
	{
		return;
	}
	int capacity = world->bodyCapacity * 2 > slot + 1 ? world->bodyCapacity * 2 : slot + 1;
	Body** bodies = aligned_alloc( 32, (size_t)capacity * sizeof( Body* ) );
	memset( bodies, 0, (size_t)capacity * sizeof( Body* ) );
	if ( world->bodies != NULL )
	{
		memcpy( bodies, world->bodies, (size_t)world->bodyCapacity * sizeof( Body* ) );
	}
	free( world->bodies );
	world->bodies = bodies;
	world->bodyCapacity = capacity;
}

EXPORT( createBody ) void createBody( World* world, int slot, float x, float y, float cosine, float sine )
{
	reserveBodies( world, slot );
	Body* body = aligned_alloc( 32, sizeof( Body ) );
	memset( body, 0, sizeof( Body ) );
	b2BodyDef definition = b2DefaultBodyDef();
	definition.position = (b2Vec2){ x, y };
	definition.rotation = (b2Rot){ cosine, sine };
	definition.sleepThreshold = SLEEP_SPEED;
	definition.userData = body;
	body->id = b2CreateBody( world->id, &definition );
	body->slot = slot;
	world->bodies[slot] = body;
}

EXPORT( destroyBody ) void destroyBody( World* world, int slot )
{
	Body* body = world->bodies[slot];
	b2DestroyBody( body->id );
	freeBody( world, body );
}

static void removeShapes( Body* body )
{
	for ( int i = 0; i < body->chainCount; ++i )
	{
		b2DestroyChain( body->chains[i] );
	}
	free( body->chains );
	body->chains = NULL;
	body->chainCount = 0;
	b2ShapeId shape;
	while ( b2Body_GetShapes( body->id, &shape, 1 ) == 1 )
	{
		b2DestroyShape( shape, false );
	}
}

static void addChain( Body* body, const b2Vec2* points, int count, bool loop )
{
	b2ChainDef definition = b2DefaultChainDef();
	definition.userData = body;
	definition.points = points;
	definition.count = count;
	definition.isLoop = loop;
	b2ChainId* chains = aligned_alloc( 32, (size_t)( body->chainCount + 1 ) * sizeof( b2ChainId ) );
	if ( body->chains != NULL )
	{
		memcpy( chains, body->chains, (size_t)body->chainCount * sizeof( b2ChainId ) );
	}
	free( body->chains );
	body->chains = chains;
	chains[body->chainCount++] = b2CreateChain( body->id, &definition );
}

enum ShapeKind
{
	circleShape = 0,
	polygonShape = 1,
	segmentShape = 2,
	openChainShape = 3,
	loopShape = 4,
};

static void addShape( Body* body, enum ShapeKind kind, const b2Vec2* points, int count, float radius )
{
	b2ShapeDef definition = b2DefaultShapeDef();
	definition.userData = body;
	definition.enableContactEvents = true;
	definition.enablePreSolveEvents = true;
	definition.updateBodyMass = false;
	if ( kind == circleShape )
	{
		b2Circle circle = { points[0], radius };
		b2CreateCircleShape( body->id, &definition, &circle );
	}
	else if ( kind == polygonShape )
	{
		// b2ComputeHull would merge the corners of small shapes, so the host passes hulls already.
		b2Hull hull = { .count = count };
		memcpy( hull.points, points, (size_t)count * sizeof( b2Vec2 ) );
		b2Polygon polygon = b2MakePolygon( &hull, 0.0f );
		b2CreatePolygonShape( body->id, &definition, &polygon );
	}
	else if ( kind == segmentShape )
	{
		b2Segment segment = { points[0], points[1] };
		b2CreateSegmentShape( body->id, &definition, &segment );
	}
	else
	{
		addChain( body, points, count, kind == loopShape );
	}
}

// Replaces the shapes of a body. The input holds, for each shape, its kind, point count and radius
// followed by the points. The properties have to be set again afterwards.
EXPORT( setShapes ) void setShapes( World* world, int slot, int shapeCount )
{
	Body* body = world->bodies[slot];
	removeShapes( body );
	const Word* at = g_input.data;
	for ( int i = 0; i < shapeCount; ++i )
	{
		int count = at[1].i;
		addShape( body, at[0].i, (const b2Vec2*)( at + 3 ), count, at[2].f );
		at += 3 + 2 * count;
	}
}

// The words of a body's properties, in the order the host writes them.
typedef struct Properties
{
	int32_t dynamic;
	uint32_t category;
	uint32_t collision;
	uint32_t contact;
	int32_t precise;
	int32_t ignoresTorque;
	float density;
	float friction;
	float restitution;
	float linearDamping;
	float angularDamping;
	float gravityScale;
} Properties;

EXPORT( setProperties ) void setProperties( World* world, int slot )
{
	Body* body = world->bodies[slot];
	const Properties* properties = (const Properties*)g_input.data;
	bool filtered = body->category != properties->category || body->collision != properties->collision ||
					body->contact != properties->contact;
	body->category = properties->category;
	body->collision = properties->collision;
	body->contact = properties->contact;
	b2Body_SetType( body->id, properties->dynamic ? b2_dynamicBody : b2_staticBody );

	int count = b2Body_GetShapeCount( body->id );
	b2ShapeId* shapes = aligned_alloc( 32, (size_t)( count + 1 ) * sizeof( b2ShapeId ) );
	b2Body_GetShapes( body->id, shapes, count );
	for ( int i = 0; i < count; ++i )
	{
		b2Shape_SetDensity( shapes[i], properties->density, false );
		b2Shape_SetFriction( shapes[i], properties->friction );
		b2Shape_SetRestitution( shapes[i], properties->restitution );
		if ( filtered )
		{
			refilter( shapes[i] );
		}
	}
	free( shapes );
	b2Body_ApplyMassFromShapes( body->id );
	if ( properties->dynamic && properties->ignoresTorque )
	{
		// Unlike b2Body_SetFixedRotation this lets the body keep the spin that the app gives it.
		b2MassData mass = b2Body_GetMassData( body->id );
		mass.rotationalInertia = 0.0f;
		b2Body_SetMassData( body->id, mass );
	}
	b2Body_SetLinearDamping( body->id, properties->linearDamping );
	b2Body_SetAngularDamping( body->id, properties->angularDamping );
	b2Body_SetGravityScale( body->id, properties->gravityScale );
	b2Body_SetBullet( body->id, properties->precise != 0 );
}
