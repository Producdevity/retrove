// Box2D solves the two points of a contact one after the other and only once, so a box that lands
// flat would leave spinning and drifting. More rounds let both points agree.
#include "glue.h"

#include "contact_solver.h"

void __real_b2SolveContactsTask( int start, int end, b2StepContext* context, int color, bool useBias );
void __wrap_b2SolveContactsTask( int start, int end, b2StepContext* context, int color, bool useBias )
{
	for ( int i = 0; i < CONTACT_ROUNDS; ++i )
	{
		__real_b2SolveContactsTask( start, end, context, color, useBias );
	}
}

void __real_b2SolveOverflowContacts( b2StepContext* context, bool useBias );
void __wrap_b2SolveOverflowContacts( b2StepContext* context, bool useBias )
{
	for ( int i = 0; i < CONTACT_ROUNDS; ++i )
	{
		__real_b2SolveOverflowContacts( context, useBias );
	}
}

void __real_b2ApplyRestitutionTask( int start, int end, b2StepContext* context, int color );
void __wrap_b2ApplyRestitutionTask( int start, int end, b2StepContext* context, int color )
{
	for ( int i = 0; i < CONTACT_ROUNDS; ++i )
	{
		__real_b2ApplyRestitutionTask( start, end, context, color );
	}
}

void __real_b2ApplyOverflowRestitution( b2StepContext* context );
void __wrap_b2ApplyOverflowRestitution( b2StepContext* context )
{
	for ( int i = 0; i < CONTACT_ROUNDS; ++i )
	{
		__real_b2ApplyOverflowRestitution( context );
	}
}
