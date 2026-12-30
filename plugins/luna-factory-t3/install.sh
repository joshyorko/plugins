#!/usr/bin/env bash
set -euo pipefail

repo="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
revision_arg="${1:-HEAD}"
if [[ "$#" -gt 1 || "$revision_arg" == -* ]]; then
  printf 'Usage: %s [revision]\n' "$0" >&2
  exit 2
fi
revision="$(git -C "$repo" rev-parse --verify --end-of-options "${revision_arg}^{commit}")"
workflows="${T3CODE_WORKFLOWS:-${T3CODE_HOME:-$HOME/.t3}/workflows}"
skill="${LUNA_FACTORY_T3_SKILL_DIR:-$HOME/.agents/skills/luna-factory-t3}"
policy="$workflows/luna-factory-policy"
package=plugins/luna-factory-t3
canonical=plugins/luna-factory/skills/luna-factory

# Reject incomplete revisions before touching the installation.
git -C "$repo" cat-file --batch-check <<PATHS | awk '$2 != "blob" {failed = 1} END {exit failed}'
$revision:$package/workflows/luna-factory.ts
$revision:$package/workflows/luna-factory-v2.ts
$revision:$package/workflows/v3/engine.ts
$revision:$package/workflows/v2/git.ts
$revision:$package/workflows/v2/scratch.ts
$revision:$package/workflows/v2/proof.ts
$revision:$package/workflows/v2/checks.ts
$revision:$package/workflows/v2/convergence.ts
$revision:$package/workflows/v2/candidate.ts
$revision:$package/workflows/v2/review.ts
$revision:$package/workflows/v2/repository.ts
$revision:$package/skills/luna-factory-t3/SKILL.md
$revision:$canonical/SKILL.md
$revision:$canonical/references/routing-and-evidence.md
PATHS

mkdir -p "$workflows/v3" "$workflows/v2" "$skill" "$policy/references"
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
install_blob "$package/workflows/luna-factory.ts" "$workflows/luna-factory.ts"
for helper in git scratch proof checks convergence candidate review repository; do
  install_blob "$package/workflows/v2/$helper.ts" "$workflows/v2/$helper.ts"
done
install_blob "$package/workflows/v3/engine.ts" "$workflows/v3/engine.ts"
install_blob "$package/workflows/luna-factory-v2.ts" "$workflows/luna-factory-v2.ts"
install_blob "$package/skills/luna-factory-t3/SKILL.md" "$skill/SKILL.md"
printf 'Installed Luna Factory for T3 at %s\n%s\n%s\n' "$revision" "$skill/SKILL.md" "$workflows/luna-factory-v2.ts"
