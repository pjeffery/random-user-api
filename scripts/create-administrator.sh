#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

read -rp "Administrator username: " BOOTSTRAP_USERNAME
read -rsp "Administrator password: " BOOTSTRAP_PASSWORD
echo
read -rsp "Confirm password: " CONFIRM_PASSWORD
echo

if [[ "$BOOTSTRAP_PASSWORD" != "$CONFIRM_PASSWORD" ]]; then
  echo "Passwords do not match" >&2
  exit 1
fi

export BOOTSTRAP_USERNAME BOOTSTRAP_PASSWORD

trap 'unset BOOTSTRAP_USERNAME BOOTSTRAP_PASSWORD CONFIRM_PASSWORD' EXIT

npm run administrator:create
