#!/usr/bin/env bash
# Register the Release workflow as npm trusted publisher (OIDC).
#
# Run from the workspace root, logged in to npm as an owner of the packages:
#   npm login
#   tools/scripts/npm-trust.sh                               # every public package
#   tools/scripts/npm-trust.sh @getlarge/keto-cli ...        # only these packages
#   tools/scripts/npm-trust.sh --dry-run [packages...]       # preview only
#
# npm may ask you to confirm each change in the browser (2FA).
# A package that already has a matching trusted publisher (HTTP 409) is reported and skipped.
set -o pipefail

REPOSITORY="getlarge/nestjs-tools"
WORKFLOW="release.yml"
ENVIRONMENT="npm-publish"
NPM=(npx --yes npm@12)

cd "$(dirname "$0")/../.."

flags=()
packages=()
for arg in "$@"; do
  case "$arg" in
    --*) flags+=("$arg") ;;
    *) packages+=("$arg") ;;
  esac
done

if [[ ${#packages[@]} -eq 0 ]]; then
  for manifest in packages/*/package.json; do
    read -r name private < <(node -p "const p = require('./$manifest'); p.name + ' ' + Boolean(p.private)")
    [[ "$private" == "true" ]] || packages+=("$name")
  done
fi

"${NPM[@]}" whoami >/dev/null || exit 1

configured=()
existing=()
failed=()
errors="$(mktemp)"
trap 'rm -f "$errors"' EXIT

for name in "${packages[@]}"; do
  echo "→ $name"
  # stderr is copied to a file to detect a 409; stdout stays on the terminal for the 2FA prompt.
  { "${NPM[@]}" trust github "$name" \
    --repository "$REPOSITORY" \
    --file "$WORKFLOW" \
    --environment "$ENVIRONMENT" \
    --allow-publish \
    --yes \
    ${flags[@]+"${flags[@]}"} 2>&1 1>&3 | tee "$errors" >&2; } 3>&1
  if [[ ${PIPESTATUS[0]} -eq 0 ]]; then
    configured+=("$name")
  elif grep -q "E409" "$errors"; then
    existing+=("$name")
  else
    failed+=("$name")
  fi
done

echo
echo "Configured:         ${configured[*]:-none}"
echo "Already configured: ${existing[*]:-none}"
echo "Failed:             ${failed[*]:-none}"
[[ ${#failed[@]} -eq 0 ]]
