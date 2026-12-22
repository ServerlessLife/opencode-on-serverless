#!/usr/bin/env bash
# Builds the generic session image (tools, OpenCode, the session wrapper) and pushes it to
# IMAGE_REPOSITORY:IMAGE_TAG. Needs Docker and the AWS CLI. Use a new IMAGE_TAG for every build: a
# deploy with a new image starts a new runtime version, which erases the saved state of stopped
# sessions.
set -euo pipefail
cd "$(dirname "$0")"
# Settings: versions.env, then config.env or another file named by CONFIG (a second
# environment). Without a file (the deploy workflow) they come from the environment.
set -a
source ./versions.env
config="${CONFIG:-./config.env}"
if [[ -f $config ]]; then source "$config"; fi
set +a

: "${IMAGE_REPOSITORY:?set IMAGE_REPOSITORY}" "${IMAGE_TAG:?set IMAGE_TAG}"
case "${IMAGE_ARCHITECTURE:=X86_64}" in
  X86_64) platform=linux/amd64 ;;
  ARM64) platform=linux/arm64 ;;
  *) echo "unknown IMAGE_ARCHITECTURE $IMAGE_ARCHITECTURE" >&2; exit 1 ;;
esac

image="$IMAGE_REPOSITORY:$IMAGE_TAG"
docker build --platform "$platform" --tag "$image" \
  --build-arg OPENCODE_VERSION="$OPENCODE_VERSION" \
  --build-arg PLAYWRIGHT_VERSION="$PLAYWRIGHT_VERSION" \
  image

aws ecr get-login-password | docker login --username AWS --password-stdin "${IMAGE_REPOSITORY%%/*}"
docker push "$image"
echo "pushed $image"
