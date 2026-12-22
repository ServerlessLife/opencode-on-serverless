// Writes a deployable template: copies the source template (opencode-cloud.yaml unless another
// is named), replaces every line `#include <file>.ts` with that file's code as JavaScript
// (types removed by the TypeScript compiler), indented like the line, and every mark
// `<<NAME>>` with the environment variable NAME: the release the template installs.
// Usage: node scripts/build-template.ts <output file> [source template]
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

// Lambda accepts at most this much code written into a template.
const INLINE_LIMIT = 4096;
const INCLUDE = /^( *)#include (\S+\.ts)$/;

type Target = {
  options: ts.CompilerOptions;
  check(code: string, file: string): void;
};

// Inline Lambda code is stored as index.js without a package.json, which Node loads as CommonJS.
const INLINE_LAMBDA: Target = {
  options: {
    module: ts.ModuleKind.CommonJS,
    // Without it a default import of a Node module (`import https from 'node:https'`) is
    // undefined at run time.
    esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
    removeComments: true,
  },
  check(code, file) {
    if (code.length > INLINE_LIMIT)
      throw new Error(
        `${file}: ${code.length} characters, the limit is ${INLINE_LIMIT}`,
      );
  },
};

const TARGETS: Record<string, Target> = {
  'template/site-deploy.ts': INLINE_LAMBDA,
  'claude-vm/broker.ts': INLINE_LAMBDA,
  'project-account/broker.ts': INLINE_LAMBDA,
  // CloudFront's runtime knows neither `?.` nor `??`; ES2019 output has neither. The code goes
  // through !Sub, so "${" may only start a CloudFormation variable.
  'template/router.ts': {
    options: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2019 },
    check(code, file) {
      const other = code.replaceAll('${AWS::Region}', '').includes('${');
      if (other)
        throw new Error(`${file}: "\${" is only allowed in \${AWS::Region}`);
    },
  },
};

// The release's values a template may name, each with what it must look like. A template
// names one release: they are written in, not left to stack parameters.
const RELEASE_VALUES: Record<string, RegExp> = {
  RELEASE_BUCKET: /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
  RELEASE_PREFIX: /^[\w.-]+(\/[\w.-]+)*$/,
  IMAGE_URI: /^[\w.-]+(:\d+)?(\/[\w.-]+)+:[\w.-]+$/,
  // empty for a public image
  IMAGE_REPOSITORY_ARN:
    /^(arn:aws[\w-]*:ecr:[\w-]+:\d{12}:repository\/[\w./-]+)?$/,
  // empty for a build of your own (deploy.sh)
  RELEASE_VERSION: /^(v\d+\.\d+\.\d+(-[\w.]+)?)?$/,
  OPENCODE_VERSION: /^\d+\.\d+\.\d+$/,
};
const MARK = /<<([A-Z_]+)>>/g;

function releaseValue(name: string): string {
  const pattern = RELEASE_VALUES[name];
  if (!pattern) throw new Error(`unknown mark <<${name}>>`);
  const value = process.env[name];
  if (value === undefined) throw new Error(`set ${name}`);
  if (!pattern.test(value))
    throw new Error(`${name} "${value}" does not match ${pattern}`);
  return value;
}

function include(indent: string, file: string): string {
  const target = TARGETS[file];
  if (!target) throw new Error(`no build settings for ${file}`);
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: target.options,
    fileName: file,
  }).outputText;
  target.check(code, file);
  return code
    .trimEnd()
    .split('\n')
    .map((line) => (line ? indent + line : line))
    .join('\n');
}

const [output, source = 'opencode-cloud.yaml'] = process.argv.slice(2);
if (!output)
  throw new Error(
    'usage: node scripts/build-template.ts <output file> [source template]',
  );
const template = readFileSync(new URL(`../${source}`, import.meta.url), 'utf8');
const built = template
  .split('\n')
  .map((line) => {
    const match = INCLUDE.exec(line);
    return match ? include(match[1] ?? '', match[2] ?? '') : line;
  })
  .join('\n')
  .replace(MARK, (_mark, name: string) => releaseValue(name));
writeFileSync(output, built);
