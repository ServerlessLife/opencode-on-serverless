#!/usr/bin/env bash
# Publishes a release: uploads its files and template to a public bucket, adds it to the bucket's
# list of releases (releases.json, which installations read to offer an update) and prints the
# launch-stack link. Usage: release.sh <version> <bucket> <image URI> [notes URL]
#   version    the release's version and its folder in the bucket, e.g. v1.2.0
#   bucket     a bucket whose objects everyone may read (s3:GetObject for "*")
#   image URI  the public session image of this release, e.g. public.ecr.aws/<alias>/<name>:v1.2.0
#   notes URL  optional: the release's notes (its GitHub release), linked from Settings
# The image itself is built and pushed separately (build-image.sh). Releases are never deleted:
# installations may switch back to any of them.
set -euo pipefail
cd "$(dirname "$0")"
usage='usage: release.sh <version> <bucket> <image URI> [notes URL]'
version="${1:?$usage}"
bucket="${2:?$usage}"
image="${3:?$usage}"
notes="${4:-}"
source ./versions.env

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
./package.sh "$work/release"
# The template names this release: its files, its image and its version.
RELEASE_BUCKET="$bucket" RELEASE_PREFIX="$version" IMAGE_URI="$image" IMAGE_REPOSITORY_ARN='' \
  RELEASE_VERSION="$version" OPENCODE_VERSION="$OPENCODE_VERSION" \
  node scripts/build-template.ts "$work/release/opencode-cloud.yaml"
aws s3 cp --only-show-errors --recursive --exclude content-hash \
  "$work/release" "s3://$bucket/$version"

template="https://$bucket.s3.amazonaws.com/$version/opencode-cloud.yaml"
if aws s3api head-object --bucket "$bucket" --key releases.json >/dev/null 2>&1; then
  aws s3 cp --only-show-errors "s3://$bucket/releases.json" "$work/releases.json"
fi
node scripts/releases.ts "$work/releases.json" "$version" "$OPENCODE_VERSION" "$template" "$notes" \
  >"$work/releases-new.json"
aws s3 cp --only-show-errors --content-type application/json --cache-control no-cache \
  "$work/releases-new.json" "s3://$bucket/releases.json"

encode() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }
echo "OpenCode $OPENCODE_VERSION. Launch link:"
echo "https://console.aws.amazon.com/cloudformation/home#/stacks/create/review?templateURL=$(encode "$template")&stackName=opencode-cloud"
