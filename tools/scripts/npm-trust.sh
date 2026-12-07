#!/usr/bin/env bash
# Register the Release workflow as npm trusted publisher (OIDC) for every public package.
#
# Run once from the workspace root, logged in to npm as an owner of the packages:
#   npm login
#   tools/scripts/npm-trust.sh            # configure
#   tools/scripts/npm-trust.sh --dry-run  # preview only
#
# Packages that already trust this repository's release workflow are skipped.
set -euo pipefail

REPOSITORY="getlarge/nestjs-tools"
WORKFLOW="release.yml"
ENVIRONMENT="npm-publish"
NPM=(npx --yes npm@12)

cd "$(dirname "$0")/../.."
"${NPM[@]}" whoami >/dev/null

for manifest in packages/*/package.json; do
  read -r name private < <(node -p "const p = require('./$manifest'); p.name + ' ' + Boolean(p.private)")
  if [[ "$private" == "true" ]]; then
    continue
  fi

  if "${NPM[@]}" trust list "$name" --json 2>/dev/null | grep -q "$REPOSITORY"; then
    echo "✓ $name already trusts $REPOSITORY"
    continue
  fi

  echo "→ $name"
  "${NPM[@]}" trust github "$name" \
    --repository "$REPOSITORY" \
    --file "$WORKFLOW" \
    --environment "$ENVIRONMENT" \
    --allow-publish \
    --yes \
    "$@"
done
