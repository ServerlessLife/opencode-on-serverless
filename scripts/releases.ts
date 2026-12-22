// Adds a release to the list of published releases (`releases.json` in the release bucket),
// which installations read to offer a switch to another release. Reads the current list from a
// file (absent for the first release), writes the new one to stdout; a release published again
// replaces its entry. Usage:
//   node scripts/releases.ts <current list or ""> <version> <OpenCode version> <template URL> [notes URL]
import { existsSync, readFileSync } from 'node:fs';

type Release = {
  version: string;
  opencode: string;
  date: string;
  template: string;
  notes?: string;
};

const [file, version, opencode, template, notes] = process.argv.slice(2);
if (!version || !opencode || !template)
  throw new Error(
    'usage: node scripts/releases.ts <current list or ""> <version> <OpenCode version> <template URL> [notes URL]',
  );
const current: Release[] =
  file && existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as { releases: Release[] })
        .releases
    : [];
const release: Release = {
  version,
  opencode,
  date: new Date().toISOString().slice(0, 10),
  template,
  ...(notes && { notes }),
};
const releases = [
  release,
  ...current.filter((each) => each.version !== version),
];
process.stdout.write(`${JSON.stringify({ releases }, null, 2)}\n`);
