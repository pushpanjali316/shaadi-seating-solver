import { assignSeats } from '../../shared/solver/assignSeats.js';

/**
 * AWS Lambda handler supporting both:
 * 1) AWS Step Functions task steps (`action: 'validate' | 'solve' | 'conflictReport'`)
 * 2) Direct API Gateway HTTP API invocation (CORS-enabled fallback)
 */
export async function handler(event) {
  // Step Functions task payload
  if (event && event.stepAction) {
    const { stepAction, payload } = event;

    if (stepAction === 'validate') {
      const { guests = [], tables = [], rules = {} } = payload || {};
      const totalCap = tables.reduce((s, t) => s + (t.capacity || 0), 0);
      const accessibleCap = tables.filter((t) => t.accessible).reduce((s, t) => s + (t.capacity || 0), 0);
      const wheelchairCount = guests.filter((g) => g.wheelchair).length;
      const feasiblePrecheck = guests.length <= totalCap && wheelchairCount <= accessibleCap;

      return {
        precheck: {
          feasiblePrecheck,
          totalCap,
          accessibleCap,
          wheelchairCount,
          guestCount: guests.length,
        },
      };
    }

    if (stepAction === 'solve') {
      const result = assignSeats({
        guests: payload.guests || [],
        tables: payload.tables || [],
        rules: payload.rules || {},
        prevPlan: payload.prevPlan || null,
        lockedAssignments: payload.lockedAssignments || {},
        priorityMode: payload.priorityMode || 'balanced',
        eventContext: payload.eventContext || 'Late seating adjustment',
      });
      return {
        planId: payload.planId || 'winter-shaadi-400',
        ...result,
        syncedAt: new Date().toISOString(),
      };
    }

    if (stepAction === 'conflictReport') {
      const result = assignSeats({
        guests: payload.guests || [],
        tables: payload.tables || [],
        rules: payload.rules || {},
        prevPlan: payload.prevPlan || null,
      });
      return {
        planId: payload.planId || 'winter-shaadi-400',
        status: 'INFEASIBLE',
        conflicts: result.conflicts,
        options: [],
        syncedAt: new Date().toISOString(),
      };
    }
  }

  // API Gateway HTTP API v2 event
  try {
    const body = typeof event?.body === 'string' ? JSON.parse(event.body) : event?.body || event;
    const result = assignSeats({
      guests: body.guests || [],
      tables: body.tables || [],
      rules: body.rules || {},
      prevPlan: body.prevPlan || null,
      lockedAssignments: body.lockedAssignments || {},
      priorityMode: body.priorityMode || 'balanced',
      eventContext: body.eventContext || 'API replan request',
    });

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
      body: JSON.stringify({
        planId: body.planId || 'winter-shaadi-400',
        ...result,
        message: `Solved on AWS Lambda (${result.status})`,
      }),
    };
  } catch (err) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ error: err.message }),
    };
  }
}
