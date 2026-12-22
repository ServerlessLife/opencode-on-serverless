// Custom resource `SiteDeploy`, the one function whose code is written into the template
// (scripts/build-template.ts): it is what brings all other code into the stack's region. It copies a
// release's Lambda archives into the code bucket and its web files into the site bucket, and
// empties both buckets when the stack is deleted. Must stay self-contained and small: inline
// code is limited to 4096 characters.
import https from 'node:https';
import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';

type Properties = {
  ReleaseBucket: string;
  ReleasePrefix: string;
  SiteBucket: string;
  CodeBucket: string;
};
/** `web.json` of a release: every web file with its content type. */
type WebManifest = { files: Record<string, string> };

const ARCHIVES = {
  PortalKey: 'portal.zip',
  TokenKey: 'token.zip',
  SetupKey: 'setup.zip',
};
const PARALLEL = 16;
// The release bucket may be in another region than the stack.
const s3 = new S3Client({ followRegionRedirects: true });

async function empty(bucket: string): Promise<void> {
  for (;;) {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
    const objects = (page.Contents ?? []).map(({ Key }) => ({ Key }));
    if (!objects.length) return;
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: objects },
      }),
    );
  }
}

function copy(
  from: Properties,
  key: string,
  bucket: string,
  to: string,
  contentType?: string,
) {
  const source = `${from.ReleaseBucket}/${from.ReleasePrefix}/${key}`;
  return s3.send(
    new CopyObjectCommand({
      CopySource: source.split('/').map(encodeURIComponent).join('/'),
      Bucket: bucket,
      Key: to,
      ...(contentType && {
        ContentType: contentType,
        MetadataDirective: 'REPLACE',
      }),
    }),
  );
}

async function deploy(release: Properties): Promise<Record<string, string>> {
  const keys: Record<string, string> = {};
  for (const [output, archive] of Object.entries(ARCHIVES)) {
    const key = `${release.ReleasePrefix}/${archive}`;
    await copy(release, archive, release.CodeBucket, key);
    keys[output] = key;
  }
  const manifest = await s3.send(
    new GetObjectCommand({
      Bucket: release.ReleaseBucket,
      Key: `${release.ReleasePrefix}/web.json`,
    }),
  );
  const { files } = JSON.parse(
    (await manifest.Body?.transformToString()) ?? '',
  ) as WebManifest;
  const pending = Object.entries(files);
  while (pending.length) {
    await Promise.all(
      pending
        .splice(0, PARALLEL)
        .map(([name, type]) =>
          copy(release, `web/${name}`, release.SiteBucket, name, type),
        ),
    );
  }
  return keys;
}

function respond(
  event: CloudFormationCustomResourceEvent,
  data?: Record<string, string>,
  reason?: string,
) {
  const body = JSON.stringify({
    Status: data ? 'SUCCESS' : 'FAILED',
    Reason: reason ?? 'See the CloudWatch log of the function',
    PhysicalResourceId: 'site-deploy',
    StackId: event.StackId,
    RequestId: event.RequestId,
    LogicalResourceId: event.LogicalResourceId,
    Data: data,
  });
  return new Promise<void>((resolve, reject) => {
    const headers = {
      'content-type': '',
      'content-length': Buffer.byteLength(body),
    };
    https
      .request(event.ResponseURL, { method: 'PUT', headers }, (response) => {
        response.resume();
        response.on('end', resolve);
      })
      .on('error', reject)
      .end(body);
  });
}

export async function handler(
  event: CloudFormationCustomResourceEvent,
): Promise<void> {
  const release = event.ResourceProperties as unknown as Properties;
  try {
    if (event.RequestType === 'Delete') {
      await empty(release.SiteBucket);
      await empty(release.CodeBucket);
      await respond(event, {});
    } else {
      await respond(event, await deploy(release));
    }
  } catch (error) {
    console.error('failed', error);
    await respond(event, undefined, String(error));
  }
}
