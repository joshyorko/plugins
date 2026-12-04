#!/usr/bin/env bash
set -euo pipefail

repo="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
mode="v1"
revision_arg="${1:-HEAD}"
if [[ "${1:-}" == "--v2" ]]; then
  mode="v2"
  revision_arg="${2:-HEAD}"
  if [[ "$#" -gt 2 ]]; then
    printf 'Usage: %s [revision] | %s --v2 [revision]\n' "$0" "$0" >&2
    exit 2
  fi
elif [[ "$#" -gt 1 ]]; then
  printf 'Usage: %s [revision] | %s --v2 [revision]\n' "$0" "$0" >&2
  exit 2
fi
revision="$(git -C "$repo" rev-parse --verify "${revision_arg}^{commit}")"
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
skill="$HOME/.agents/skills/luna-factory-t3"
policy="$workflows/luna-factory-policy"
package=plugins/luna-factory-t3
canonical=plugins/luna-factory/skills/luna-factory

if [[ "$mode" == "v2" ]]; then
  git -C "$repo" cat-file --batch-check <<PATHS | awk '$2 != "blob" {failed = 1} END {exit failed}'
$revision:$package/workflows/luna-factory-v2.ts
$revision:$package/workflows/v2/convergence.ts
$revision:$package/workflows/v2/proof.ts
PATHS
else
  # Read all four paths from one commit before changing the baseline installation.
  git -C "$repo" cat-file --batch-check <<PATHS | awk '$2 != "blob" {failed = 1} END {exit failed}'
$revision:$package/workflows/luna-factory.ts
$revision:$package/skills/luna-factory-t3/SKILL.md
$revision:$canonical/SKILL.md
$revision:$canonical/references/routing-and-evidence.md
PATHS
fi

if [[ "$mode" == "v2" ]]; then
  mkdir -p "$workflows/v2"
else
  mkdir -p "$workflows" "$skill" "$policy/references"
fi
temp=''
trap 'if [[ -n "$temp" ]]; then rm -f -- "$temp"; fi' EXIT
install_blob() {
  local path="$1" destination="$2"
  temp="$(mktemp "$(dirname "$destination")/.luna-factory-install.XXXXXX")"
  git -C "$repo" show "$revision:$path" > "$temp"
  chmod 0644 "$temp"
  mv -T -- "$temp" "$destination"
  temp=''
}

if [[ "$mode" == "v2" ]]; then
  install_blob "$package/workflows/luna-factory-v2.ts" "$workflows/luna-factory-v2.ts"
  install_blob "$package/workflows/v2/convergence.ts" "$workflows/v2/convergence.ts"
  install_blob "$package/workflows/v2/proof.ts" "$workflows/v2/proof.ts"
  printf 'Installed opt-in Luna Factory V2 at %s\n%s\n' "$revision" "$workflows/luna-factory-v2.ts"
  exit 0
fi

install_blob "$canonical/SKILL.md" "$policy/SKILL.md"
install_blob "$canonical/references/routing-and-evidence.md" "$policy/references/routing-and-evidence.md"
install_blob "$package/skills/luna-factory-t3/SKILL.md" "$skill/SKILL.md"
install_blob "$package/workflows/luna-factory.ts" "$workflows/luna-factory.ts"
printf 'Installed Luna Factory for T3 at %s\n%s\n%s\n' "$revision" "$skill/SKILL.md" "$workflows/luna-factory.ts"
