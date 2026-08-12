#!/bin/bash

set -e

instruction() {
  echo "usage: ./deploy.sh <env>"
  echo ""
  echo "env: eg. int, staging, prod, ..."
  echo ""
  echo "for example: ./deploy.sh int"
}

if [ $# -eq 0 ]; then
  instruction
  exit 1
elif [ $# -eq 1 ]; then
  STAGE="$1"

  case "$STAGE" in
    prod)
      AWS_PROFILE_NAME=ofcprod
      ;;
    dev)
      AWS_PROFILE_NAME=ofcdev
      ;;
    *)
      echo "unsupported env: $STAGE (expected dev or prod)"
      exit 1
      ;;
  esac

  npm ci
  AWS_PROFILE="$AWS_PROFILE_NAME" AWS_REGION=eu-central-1 \
    node_modules/.bin/sls deploy -s "$STAGE" -r eu-central-1 \
    --aws-profile "$AWS_PROFILE_NAME"
else
  instruction
  exit 1
fi
