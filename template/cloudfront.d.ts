// The part of the CloudFront Functions runtime (cloudfront-js-2.0) that the router uses.
declare module 'cloudfront' {
  const cf: { updateRequestOrigin(origin: { domainName: string }): void };
  export default cf;
}
