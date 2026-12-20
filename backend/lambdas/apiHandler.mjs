import { SFNClient, StartSyncExecutionCommand } from '@aws-sdk/client-sfn';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

const sfn = new SFNClient({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export async function handler(event) {
  try {
    const body = typeof event?.body === 'string' ? JSON.parse(event.body) : event?.body || {};
    const planId = body.planId || 'winter-shaadi-400';

    const execution = await sfn.send(
      new StartSyncExecutionCommand({
        stateMachineArn: process.env.STATE_MACHINE_ARN,
        input: JSON.stringify({ ...body, planId }),
      })
    );

    if (execution.status !== 'SUCCEEDED') {
      return reply(502, {
        error: 'Workflow failed',
        status: execution.status,
        code: execution.error,
        cause: execution.cause,
      });
    }

    const result = JSON.parse(execution.output);

    let saved = false;
    try {
      const fullResult = JSON.stringify(result);
      await ddb.send(
        new PutCommand({
          TableName: process.env.TABLE_NAME,
          Item: {
            planId,
            sk: `REPLAN#${new Date().toISOString()}`,
            status: result.status,
            eventContext: body.eventContext || 'API replan request',
            guestCount: (body.guests || []).length,
            conflictCount: (result.conflicts || []).length,
            optionCount: (result.options || []).length,
            result: fullResult.length < 300000 ? fullResult : undefined,
          },
        })
      );
      saved = true;
    } catch (dbErr) {
      console.error('DynamoDB write failed', dbErr);
    }

    return reply(200, {
      ...result,
      planId,
      saved,
      executionArn: execution.executionArn,
      message: `Solved via Step Functions (${result.status})`,
    });
  } catch (err) {
    console.error(err);
    return reply(500, { error: err.message });
  }
}