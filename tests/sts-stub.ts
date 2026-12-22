type Config = { credentials?: unknown };

export class STSClient {
  config: { credentials: () => Promise<unknown> } | undefined;
  constructor(config?: Config) {
    this.config = config && { credentials: async () => config.credentials };
  }
  send() {
    // the tests never send an STS command through this stub
  }
}
class Command {
  input: unknown;
  constructor(input: unknown) {
    this.input = input;
  }
}
export class GetWebIdentityTokenCommand extends Command {}
export class AssumeRoleCommand extends Command {}
export class AssumeRoleWithWebIdentityCommand extends Command {}
export class GetSessionTokenCommand extends Command {}
