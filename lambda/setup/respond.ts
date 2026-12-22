// Answers CloudFormation for a custom resource: the result is sent to the address the request
// carries. Without an answer the stack waits for an hour, so every path must end here.
import https from 'node:https';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';

type Result = {
  status: 'SUCCESS' | 'FAILED';
  /** Fixed per resource: a changed id would make CloudFormation replace the resource. */
  physicalId: string;
  data?: Record<string, string>;
  reason?: string;
};

export function respond(
  event: CloudFormationCustomResourceEvent,
  { status, physicalId, data = {}, reason }: Result,
): Promise<void> {
  const body = JSON.stringify({
    Status: status,
    Reason: reason ?? 'See the CloudWatch log of the function',
    PhysicalResourceId: physicalId,
    StackId: event.StackId,
    RequestId: event.RequestId,
    LogicalResourceId: event.LogicalResourceId,
    Data: data,
  });
  return new Promise((resolve, reject) => {
    const request = https.request(
      event.ResponseURL,
      {
        method: 'PUT',
        // The address is pre-signed for a request without a content type.
        headers: {
          'content-type': '',
          'content-length': Buffer.byteLength(body),
        },
      },
      (response) => {
        response.resume();
        response.on('end', resolve);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

/** Runs a custom resource's work and reports its result, or its failure, to CloudFormation. */
export async function answer(
  event: CloudFormationCustomResourceEvent,
  physicalId: string,
  work: () => Promise<Record<string, string>>,
): Promise<void> {
  try {
    await respond(event, { status: 'SUCCESS', physicalId, data: await work() });
  } catch (error) {
    console.error('failed', error);
    await respond(event, {
      status: 'FAILED',
      physicalId,
      reason: String(error),
    });
  }
}
