#include "glue.h"

#include <stdlib.h>
#include <string.h>

enum JointKind
{
	pinJoint = 0,
	fixedJoint = 1,
	slidingJoint = 2,
	springJoint = 3,
	limitJoint = 4,
};

// The words of a joint, in the order the host writes them.
typedef struct Joint
{
	int32_t kind;
	int32_t slotA;
	int32_t slotB;
	b2Vec2 anchorA;
	b2Vec2 anchorB;
	b2Vec2 axis;
	float referenceAngle;
	float length;
	int32_t limited;
	float lower;
	float upper;
	int32_t driven;
	float torque;
	float speed;
	float frequency;
	float damping;
} Joint;

static void reserveJoints( World* world, int slot )
{
	if ( slot < world->jointCapacity )
	{
		return;
	}
	int capacity = world->jointCapacity * 2 > slot + 1 ? world->jointCapacity * 2 : slot + 1;
	b2JointId* joints = aligned_alloc( 32, (size_t)capacity * sizeof( b2JointId ) );
	memset( joints, 0, (size_t)capacity * sizeof( b2JointId ) );
	if ( world->joints != NULL )
	{
		memcpy( joints, world->joints, (size_t)world->jointCapacity * sizeof( b2JointId ) );
	}
	free( world->joints );
	world->joints = joints;
	world->jointCapacity = capacity;
}

static b2JointId createPin( b2WorldId world, b2BodyId a, b2BodyId b, const Joint* joint )
{
	b2RevoluteJointDef definition = b2DefaultRevoluteJointDef();
	definition.bodyIdA = a;
	definition.bodyIdB = b;
	definition.localAnchorA = joint->anchorA;
	definition.localAnchorB = joint->anchorB;
	definition.referenceAngle = joint->referenceAngle;
	return b2CreateRevoluteJoint( world, &definition );
}

static b2JointId createFixed( b2WorldId world, b2BodyId a, b2BodyId b, const Joint* joint )
{
	b2WeldJointDef definition = b2DefaultWeldJointDef();
	definition.bodyIdA = a;
	definition.bodyIdB = b;
	definition.localAnchorA = joint->anchorA;
	definition.localAnchorB = joint->anchorB;
	definition.referenceAngle = joint->referenceAngle;
	return b2CreateWeldJoint( world, &definition );
}

static b2JointId createSliding( b2WorldId world, b2BodyId a, b2BodyId b, const Joint* joint )
{
	b2PrismaticJointDef definition = b2DefaultPrismaticJointDef();
	definition.bodyIdA = a;
	definition.bodyIdB = b;
	definition.localAnchorA = joint->anchorA;
	definition.localAnchorB = joint->anchorB;
	definition.localAxisA = joint->axis;
	definition.referenceAngle = joint->referenceAngle;
	return b2CreatePrismaticJoint( world, &definition );
}

static b2JointId createDistance( b2WorldId world, b2BodyId a, b2BodyId b, const Joint* joint )
{
	b2DistanceJointDef definition = b2DefaultDistanceJointDef();
	definition.bodyIdA = a;
	definition.bodyIdB = b;
	definition.localAnchorA = joint->anchorA;
	definition.localAnchorB = joint->anchorB;
	definition.length = joint->length;
	return b2CreateDistanceJoint( world, &definition );
}

static void tune( b2JointId id, const Joint* joint )
{
	switch ( joint->kind )
	{
		case pinJoint:
			b2RevoluteJoint_SetLimits( id, joint->lower, joint->upper );
			b2RevoluteJoint_EnableLimit( id, joint->limited != 0 );
			b2RevoluteJoint_SetMaxMotorTorque( id, joint->torque );
			b2RevoluteJoint_SetMotorSpeed( id, joint->speed );
			b2RevoluteJoint_EnableMotor( id, joint->driven != 0 );
			break;
		case slidingJoint:
			b2PrismaticJoint_SetLimits( id, joint->lower, joint->upper );
			b2PrismaticJoint_EnableLimit( id, joint->limited != 0 );
			break;
		case springJoint:
			b2DistanceJoint_SetSpringHertz( id, joint->frequency );
			b2DistanceJoint_SetSpringDampingRatio( id, joint->damping );
			b2DistanceJoint_EnableSpring( id, joint->frequency > 0.0f );
			break;
		case limitJoint:
			// A spring without stiffness leaves only the limit, like a rope.
			b2DistanceJoint_SetSpringHertz( id, 0.0f );
			b2DistanceJoint_EnableSpring( id, true );
			b2DistanceJoint_SetLengthRange( id, 0.0f, joint->upper );
			b2DistanceJoint_EnableLimit( id, true );
			break;
		default:
			break;
	}
}

EXPORT( createJoint ) void createJoint( World* world, int slot )
{
	reserveJoints( world, slot );
	const Joint* joint = (const Joint*)g_input.data;
	b2BodyId a = world->bodies[joint->slotA]->id, b = world->bodies[joint->slotB]->id;
	b2JointId id;
	switch ( joint->kind )
	{
		case pinJoint:
			id = createPin( world->id, a, b, joint );
			break;
		case fixedJoint:
			id = createFixed( world->id, a, b, joint );
			break;
		case slidingJoint:
			id = createSliding( world->id, a, b, joint );
			break;
		default:
			id = createDistance( world->id, a, b, joint );
			break;
	}
	world->joints[slot] = id;
	tune( id, joint );
	b2Joint_WakeBodies( id );
}

EXPORT( tuneJoint ) void tuneJoint( World* world, int slot )
{
	tune( world->joints[slot], (const Joint*)g_input.data );
	b2Joint_WakeBodies( world->joints[slot] );
}

EXPORT( destroyJoint ) void destroyJoint( World* world, int slot )
{
	// Box2D removes the joints of a destroyed body itself.
	if ( b2Joint_IsValid( world->joints[slot] ) )
	{
		b2DestroyJoint( world->joints[slot] );
	}
	world->joints[slot] = b2_nullJointId;
}

// Leaves the force and the torque that a joint applied in the last step in the output.
EXPORT( readJoint ) void readJoint( World* world, int slot )
{
	b2Vec2 force = b2Joint_GetConstraintForce( world->joints[slot] );
	g_output.count = 0;
	pushFloat( &g_output, force.x );
	pushFloat( &g_output, force.y );
	pushFloat( &g_output, b2Joint_GetConstraintTorque( world->joints[slot] ) );
}
