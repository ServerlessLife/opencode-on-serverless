// The CloudFront function of the one public address, written into the template by
// scripts/build-template.ts. It runs in CloudFront's own JavaScript runtime (cloudfront-js-2.0), which
// calls `handler`. CloudFormation fills in the region variable; the code may hold no other one.
// No `?.` or `??`: the build would rewrite them into code that is hard to read in the template.
import cf from 'cloudfront';

type Value = { value: string };
type ViewerRequest = {
  uri: string;
  headers: { host: Value } & Record<string, Value | undefined>;
  cookies: Record<string, Value | undefined>;
  querystring: Record<string, Value | undefined>;
};
type Refusal = { statusCode: number; statusDescription: string };

// oxlint-disable-next-line no-unused-vars -- CloudFront calls it by name
function handler(event: { request: ViewerRequest }): ViewerRequest | Refusal {
  const request = event.request;
  const session = request.uri.match(/^\/s\/([a-z0-9]+)(\/.*)?$/);
  if (!session) {
    // The OpenCode UI also polls its own address as if it were a server; answer that at
    // the edge so it never reaches the portal Lambda.
    if (
      request.uri.indexOf('/api/') === 0 &&
      !/^\/api\/(sessions|tasks|settings|admin|keys|github-token|version)(\/|$)/.test(
        request.uri,
      )
    ) {
      return { statusCode: 404, statusDescription: 'Not Found' };
    }
    // Portal requests: the Lambda needs the public host name for redirects and CORS.
    request.headers['x-public-host'] = { value: request.headers.host.value };
    return request;
  }
  const token = request.cookies.oc_jwt && request.cookies.oc_jwt.value;
  if (!token) return { statusCode: 401, statusDescription: 'Unauthorized' };
  request.uri = session[2] || '/';
  // AgentCore takes the Authorization header for the login token, so OpenCode's own
  // credentials travel as its auth_token query parameter instead.
  const own =
    request.headers.authorization && request.headers.authorization.value;
  if (own && own.indexOf('Basic ') === 0) {
    request.querystring.auth_token = {
      value: encodeURIComponent(own.slice(6)),
    };
  }
  request.headers.authorization = { value: 'Bearer ' + token };
  // HTTP/2 to the VM for everything but WebSocket handshakes: over HTTP/1.1 the session
  // endpoint breaks streamed responses to requests without a body.
  if (!request.headers['sec-websocket-key']) {
    request.headers[
      'x-amzn-bedrock-agentcore-runtime-session-target-transport'
    ] = { value: 'h2c' };
  }
  cf.updateRequestOrigin({
    domainName:
      '8081--' +
      session[1] +
      '.runtime.bedrock-agentcore.${AWS::Region}.on.aws',
  });
  return request;
}
