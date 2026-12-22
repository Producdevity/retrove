// Searches for bodies. The output starts with the number of results.
#include "glue.h"

static void begin( void )
{
	g_output.count = 0;
	pushInt( &g_output, 0 );
}

static float foundOnRay( b2ShapeId shape, b2Vec2 point, b2Vec2 normal, float fraction, void* context )
{
	(void)context;
	// A ray that starts inside a shape has no normal there and does not enter it.
	if ( normal.x == 0.0f && normal.y == 0.0f )
	{
		return -1.0f;
	}
	pushInt( &g_output, bodyOfShape( shape )->slot );
	pushFloat( &g_output, point.x );
	pushFloat( &g_output, point.y );
	pushFloat( &g_output, normal.x );
	pushFloat( &g_output, normal.y );
	pushFloat( &g_output, fraction );
	g_output.data[0].i += 1;
	return 1.0f;
}

EXPORT( alongRay ) void alongRay( World* world, float x, float y, float acrossX, float acrossY )
{
	begin();
	b2World_CastRay( world->id, (b2Vec2){ x, y }, (b2Vec2){ acrossX, acrossY }, b2DefaultQueryFilter(), foundOnRay, NULL );
}

static void pushFound( b2ShapeId shape )
{
	pushInt( &g_output, bodyOfShape( shape )->slot );
	g_output.data[0].i += 1;
}

static bool foundInBox( b2ShapeId shape, void* context )
{
	(void)context;
	pushFound( shape );
	return true;
}

EXPORT( inBox ) void inBox( World* world, float left, float bottom, float right, float top )
{
	begin();
	b2Vec2 corners[4] = { { left, bottom }, { right, bottom }, { right, top }, { left, top } };
	b2ShapeProxy proxy = b2MakeProxy( corners, 4, 0.0f );
	b2World_OverlapShape( world->id, &proxy, b2DefaultQueryFilter(), foundInBox, NULL );
}

static bool foundNearPoint( b2ShapeId shape, void* context )
{
	if ( b2Shape_TestPoint( shape, *(const b2Vec2*)context ) )
	{
		pushFound( shape );
	}
	return true;
}

EXPORT( atPoint ) void atPoint( World* world, float x, float y )
{
	begin();
	b2Vec2 point = { x, y };
	b2World_OverlapAABB( world->id, (b2AABB){ point, point }, b2DefaultQueryFilter(), foundNearPoint, &point );
}
