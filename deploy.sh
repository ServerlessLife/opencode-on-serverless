#!/usr/bin/env bash
# Deploys the OpenCode cloud sessions stack from this folder: packages the web UI and the Lambda
# code (package.sh), uploads the result to ARTIFACT_BUCKET and runs CloudFormation. Needs node 24+
# with npm, zip, curl and the AWS CLI. The session image must be pushed first (build-image.sh).
set -euo pipefail
cd "$(dirname "$0")"
# Settings: versions.env, then config.env or another file named by CONFIG (a second
# environment). Without a file (the deploy workflow) they come from the environment.
set -a
source ./versions.env
config="${CONFIG:-./config.env}"
if [[ -f $config ]]; then source "$config"; fi
set +a

: "${STACK_NAME:?set STACK_NAME}" "${ARTIFACT_BUCKET:?set ARTIFACT_BUCKET}"
: "${IMAGE_REPOSITORY:?set IMAGE_REPOSITORY}" "${IMAGE_TAG:?set IMAGE_TAG}"
ARTIFACT_PREFIX="${ARTIFACT_PREFIX:-opencode-cloud}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The files the template takes its code and web UI from, under a folder named by their content
# (so an unchanged build changes nothing in the stack).
./package.sh "$work/release"
release_prefix="$ARTIFACT_PREFIX/$(cat "$work/release/content-hash")"
aws s3 cp --only-show-errors --recursive --exclude content-hash \
  "$work/release" "s3://$ARTIFACT_BUCKET/$release_prefix"
# The template names these files and the image. A build of your own has no release version: its
# Settings show the build, and it is updated from here, not from Settings.
RELEASE_BUCKET="$ARTIFACT_BUCKET" RELEASE_PREFIX="$release_prefix" \
  IMAGE_URI="$IMAGE_REPOSITORY:$IMAGE_TAG" IMAGE_REPOSITORY_ARN="${IMAGE_REPOSITORY_ARN:-}" \
  RELEASE_VERSION='' node scripts/build-template.ts "$work/opencode-cloud.yaml"

role_args=()
if [[ -n ${CLOUDFORMATION_ROLE_ARN:-} ]]; then
  role_args=(--role-arn "$CLOUDFORMATION_ROLE_ARN")
fi

# A setting that is not set is left out: a new stack then takes the template's default, an
# existing stack keeps its value.
parameters=()
while read -r parameter variable; do
  if [[ -v $variable ]]; then parameters+=("$parameter=${!variable}"); fi
done <<'SETTINGS'
NamePrefix NAME_PREFIX
RuntimeName RUNTIME_NAME
ImageArchitecture IMAGE_ARCHITECTURE
FirstAdmin FIRST_ADMIN
GitHubMode GITHUB_MODE
ClientIdParameter CLIENT_ID_PARAMETER
ClientSecretParameter CLIENT_SECRET_PARAMETER
PrivateKeyParameter PRIVATE_KEY_PARAMETER
SharedTokenParameter SHARED_TOKEN_PARAMETER
UserTokenPath USER_TOKEN_PATH
SessionEnvPath SHARED_ENV_PATH
UserEnvPath USER_ENV_PATH
AwsKeysPath AWS_KEYS_PATH
AgentRolePattern AGENT_ROLE_PATTERN
SessionPolicyArns SESSION_POLICY_ARNS
SETTINGS

aws cloudformation deploy \
  --stack-name "$STACK_NAME" \
  --template-file "$work/opencode-cloud.yaml" \
  --s3-bucket "$ARTIFACT_BUCKET" --s3-prefix "$ARTIFACT_PREFIX" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  "${role_args[@]}" \
  ${parameters[@]+--parameter-overrides "${parameters[@]}"}

aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text
