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
package=plugins/luna-factory-t3
helpers=(candidate checkpoints checks convergence dispute engine git packet proof registration repository review scratch)
for file in workflows/luna-factory-t3.ts skills/luna-factory-t3/SKILL.md "${helpers[@]}"; do
  [[ "$file" == */* ]] || file="workflows/lib/$file.ts"
  git -C "$repo" cat-file -e "$revision:$package/$file"
done

mkdir -p "$workflows/lib" "$skill"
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

for helper in "${helpers[@]}"; do
  install_blob "$package/workflows/lib/$helper.ts" "$workflows/lib/$helper.ts"
done
install_blob "$package/workflows/luna-factory-t3.ts" "$workflows/luna-factory-t3.ts"
install_blob "$package/skills/luna-factory-t3/SKILL.md" "$skill/SKILL.md"
printf 'Installed Luna Factory T3 at %s\n%s\n%s\n' "$revision" "$skill/SKILL.md" "$workflows/luna-factory-t3.ts"
