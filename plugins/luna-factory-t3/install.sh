#!/usr/bin/env bash
set -euo pipefail

repo="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
revision="$(git -C "$repo" rev-parse --verify "${1:-HEAD}^{commit}")"
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
skill="$HOME/.agents/skills/luna-factory-t3"
policy="$workflows/luna-factory-policy"
package=plugins/luna-factory-t3
canonical=plugins/luna-factory/skills/luna-factory

# Read all four paths from one commit before changing the installation.
git -C "$repo" cat-file --batch-check <<PATHS | awk '$2 != "blob" {failed = 1} END {exit failed}'
$revision:$package/workflows/luna-factory.ts
$revision:$package/skills/luna-factory-t3/SKILL.md
$revision:$canonical/SKILL.md
$revision:$canonical/references/routing-and-evidence.md
PATHS

mkdir -p "$workflows" "$skill" "$policy/references"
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

install_blob "$canonical/SKILL.md" "$policy/SKILL.md"
install_blob "$canonical/references/routing-and-evidence.md" "$policy/references/routing-and-evidence.md"
install_blob "$package/skills/luna-factory-t3/SKILL.md" "$skill/SKILL.md"
install_blob "$package/workflows/luna-factory.ts" "$workflows/luna-factory.ts"
printf 'Installed Luna Factory for T3 at %s\n%s\n%s\n' "$revision" "$skill/SKILL.md" "$workflows/luna-factory.ts"
