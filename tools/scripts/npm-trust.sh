#!/usr/bin/env bash
# Register the Release workflow as npm trusted publisher (OIDC).
#
# Run from the workspace root, logged in to npm as an owner of the packages:
#   npm login
#   tools/scripts/npm-trust.sh --dry-run [packages...]   # check only, change nothing
#   tools/scripts/npm-trust.sh [packages...]             # configure what is missing
#
# Without package names, every public package in packages/* is processed.
# For each package the script reads the existing trusted publishers (`npm trust list`) and
# only creates one when none trusts this repository's release workflow. npm may ask you to
# confirm in the browser (2FA); the prompt is shown as usual.
set -o pipefail

REPOSITORY="getlarge/nestjs-tools"
WORKFLOW="release.yml"
ENVIRONMENT="npm-publish"
NPM=(npx --yes npm@12)

cd "$(dirname "$0")/../.."

dry_run=false
packages=()
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=true ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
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

# npm only shows its 2FA prompt when stdout is a terminal, so commands whose output must be
# read run under a pseudo-terminal (`script`), with a copy of the output kept in a file.
run_in_tty() {
  local log="$1"
  shift
  if script --version >/dev/null 2>&1; then
    # util-linux (Linux)
    script -qefc "$(printf '%q ' "$@")" /dev/null | tee "$log"
  else
    # BSD (macOS)
    script -q /dev/null "$@" | tee "$log"
  fi
}

# Prints "match <environment>" when a GitHub trusted publisher for $REPOSITORY/$WORKFLOW
# exists in the `npm trust list --json` output, "none" when there is none.
find_match() {
  node -e '
    const fs = require("node:fs");
    const [file, repository, workflow] = process.argv.slice(1);
    const text = fs.readFileSync(file, "utf8").replace(/\r/g, "").replace(/\x1b\[[0-9;]*m/g, "");
    const configs = [];
    for (const block of text.match(/^[\[{][\s\S]*?^[\]}]$/gm) || []) {
      try { configs.push(...[].concat(JSON.parse(block))); } catch {}
    }
    const match = configs.find((c) => c.repository === repository && c.file === workflow);
    console.log(match ? `match ${match.environment || "(any)"}` : "none");
  ' "$1" "$REPOSITORY" "$WORKFLOW"
}

configured=()
existing=()
missing=()
failed=()
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

for name in "${packages[@]}"; do
  echo "→ $name: checking trusted publishers"
  if ! run_in_tty "$log" "${NPM[@]}" trust list "$name" --json; then
    failed+=("$name (list)")
    continue
  fi

  read -r result environment < <(find_match "$log")
  if [[ "$result" == "match" ]]; then
    echo "  already trusts $REPOSITORY/$WORKFLOW (environment: $environment)"
    existing+=("$name")
    continue
  fi

  if $dry_run; then
    echo "  missing: would trust $REPOSITORY/$WORKFLOW (environment: $ENVIRONMENT)"
    missing+=("$name")
    continue
  fi

  echo "  creating trusted publisher"
  if run_in_tty "$log" "${NPM[@]}" trust github "$name" \
    --repository "$REPOSITORY" \
    --file "$WORKFLOW" \
    --environment "$ENVIRONMENT" \
    --allow-publish \
    --yes; then
    configured+=("$name")
  elif grep -q "E409" "$log"; then
    # npm refuses a configuration that an existing one would also match.
    existing+=("$name")
  else
    failed+=("$name")
  fi
done

echo
echo "Already configured: ${existing[*]:-none}"
if $dry_run; then
  echo "Missing:            ${missing[*]:-none}"
else
  echo "Configured now:     ${configured[*]:-none}"
fi
echo "Failed:             ${failed[*]:-none}"
[[ ${#failed[@]} -eq 0 ]]
