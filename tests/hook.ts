// Replaces the AWS STS client with a stand-in for the local tests (see README.md here).
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@aws-sdk/client-sts')
      return {
        url: new URL('./sts-stub.ts', import.meta.url).href,
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});
