#!/usr/bin/env bash
# Builds the files of a release into a folder: portal.zip, token.zip and setup.zip (the Lambda
# code), web/ (OpenCode's web UI plus this project's pages) with its list web.json, the two
# templates for a project account that Settings links to (agent-role.yaml, agent-broker.yaml), and
# `content-hash` (a short hash of all of it). Used by deploy.sh (your own bucket) and release.sh
# (a public release), which then write the template into the folder: it names where the files
# go, so they build it (scripts/build-template.ts). Needs node 24+ with npm, zip and curl; the
# `opencode` binary of OPENCODE_VERSION (the web UI is copied out of it) is installed into
# .cache/ when it is not on PATH.
set -euo pipefail
cd "$(dirname "$0")"
out="${1:?usage: package.sh <output folder>}"
# Settings: versions.env, then config.env or another file named by CONFIG (a second
# environment). Without a file (the deploy workflow) they come from the environment.
set -a
source ./versions.env
config="${CONFIG:-./config.env}"
if [[ -f $config ]]; then source "$config"; fi
set +a

# The web UI is copied out of the opencode binary of the pinned version. If that version is not
# on PATH, a private copy is installed under .cache/ (it does not touch an installed opencode).
opencode_version() {
  opencode --version 2>/dev/null | grep -oE '[0-9]+(\.[0-9]+)+' | head -1
}
if [[ "$(opencode_version)" != "$OPENCODE_VERSION" ]]; then
  private_home="$PWD/.cache/opencode-$OPENCODE_VERSION"
  if [[ ! -x $private_home/.opencode/bin/opencode ]]; then
    echo "Installing opencode $OPENCODE_VERSION into $private_home"
    mkdir -p "$private_home"
    curl -fsSL https://opencode.ai/v2/install |
      HOME="$private_home" bash -s -- --version "$OPENCODE_VERSION" --no-modify-path >/dev/null
  fi
  PATH="$private_home/.opencode/bin:$PATH"
  if [[ "$(opencode_version)" != "$OPENCODE_VERSION" ]]; then
    echo "could not install opencode $OPENCODE_VERSION" >&2
    exit 1
  fi
fi

mkdir -p "$out"
out="$(cd "$out" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# TypeScript to JavaScript for what Node cannot run from source: the Lambdas and the browser pages.
if [[ ! -d node_modules ]]; then npm ci --silent; fi
rm -rf dist
npx tsc -p tsconfig.build.json

# Web UI: OpenCode's own files plus the sessions page and the overlay script. OpenCode's service
# worker is left out: it pins the digest of the start page, which the overlay line changes.
node scripts/fetch-ui.ts "$work/web"
rm "$work/web/sw.js"
cp dist/web/*.js web/sessions.html web/signin.html docs/public/serverless-*.svg "$work/web/"
echo '<script type="module" src="/cloud.js"></script>' >>"$work/web/index.html"
rm -rf "$out/web"
cp -R "$work/web" "$out/web"
node scripts/web-manifest.ts "$out/web" >"$out/web.json"
# The compiled Lambdas are ES modules, which Node takes a .js file for only with this marker.
for name in portal token setup; do
  echo '{"type":"module"}' >"dist/lambda/$name/package.json"
  rm -f "$out/$name.zip"
  (cd "dist/lambda/$name" && zip -qrX "$out/$name.zip" .)
done
# They name no release, so they are built here (docs/guide/aws-access.md, "AWS access").
for name in agent-role agent-broker; do
  node scripts/build-template.ts "$out/$name.yaml" "project-account/$name.yaml"
done

# Of the files, not of the archives: an archive also holds the time it was made.
(cd "$out/web" && find . -type f | LC_ALL=C sort | xargs sha256sum
  cd "$OLDPWD" && find dist/lambda -type f | LC_ALL=C sort | xargs sha256sum
  cd "$out" && sha256sum agent-role.yaml agent-broker.yaml) |
  sha256sum | cut -c1-16 >"$out/content-hash"
