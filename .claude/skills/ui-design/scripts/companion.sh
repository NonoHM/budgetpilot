#!/usr/bin/env bash
# Read a companion skill that is not installed: companion.sh <name>, without a name it lists them.
# Fetches the exact commit that was read for this repository, into a cache, and prints the file to open.
# It installs nothing, and runs nothing of what it fetched.
set -euo pipefail

case "${1:-}" in
emil-design-eng | choreograph | gestures)
	repo=https://github.com/emilkowalski/skills commit=3ee2f065beba5b627beba0217d79d17b9c2a8423
	folder=skills/$1/ paths=(LICENSE "skills/$1") ;;
antialgorithm)
	repo=https://github.com/mankidev/antialgorithm commit=8e00a8ef02820454e02553e4af3f2ab597122455
	folder='' paths=(LICENSE SKILL.md visuals.md scripts/seed.py scripts/moves.py scripts/history.py) ;;
*)
	echo "usage: companion.sh emil-design-eng | choreograph | gestures | antialgorithm" >&2
	exit 2 ;;
esac

dir="${XDG_CACHE_HOME:-$HOME/.cache}/ui-design/$1-${commit:0:12}"
if [ ! -f "$dir/${folder}SKILL.md" ]; then
	mkdir -p "$(dirname "$dir")"
	new=$(mktemp -d "$dir.XXXXXX")
	trap 'rm -rf "$new"' EXIT
	git -C "$new" init -q
	# A commit is named by its content: another content cannot come under this name.
	git -C "$new" fetch -q --depth 1 "$repo" "$commit"
	git -C "$new" checkout -q "$commit" -- "${paths[@]}"
	rm -rf "$new/.git" "$dir"
	mv "$new" "$dir"
fi
echo "$dir/${folder}SKILL.md"
