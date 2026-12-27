#!/usr/bin/env bash
# Builds the App Store archive of a commit (default: HEAD) in app/build/.
# Works on an export of the commit, so uncommitted files never end up in it.
set -euo pipefail

app_id=touchflows_betteroffice
max_bytes=$((30 * 1024 * 1024)) # MAX_DOWNLOAD_SIZE in nextcloud/appstore

command -v pigz >/dev/null || { echo "pigz is required: gzip -9 exceeds the App Store size limit" >&2; exit 1; }

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse --verify "${1:-HEAD}^{commit}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git -C "$repo" archive "$commit" app LICENSE CHANGELOG.md | tar xf - -C "$work"
cd "$work/app"

version=$(sed -n 's:.*<version>\(.*\)</version>.*:\1:p' appinfo/info.xml)
[ "$(node -p "require('./package.json').version")" = "$version" ] || { echo "package.json is not at $version" >&2; exit 1; }
grep -qF "## [$version]" ../CHANGELOG.md || { echo "CHANGELOG.md has no entry for $version" >&2; exit 1; }

npm ci --no-audit --no-fund
npm run build
composer install --no-dev --no-interaction --no-progress

mkdir "$work/$app_id"
cp -r appinfo assets css dist img js lib templates vendor ../LICENSE ../CHANGELOG.md "$work/$app_id/"
find "$work/$app_id" \( -name '*.map' -o -name '*.map.license' \) -delete

mkdir -p "$repo/app/build"
archive="$repo/app/build/$app_id-$version.tar.gz"
tar cf - -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' \
	--mtime="@$(git -C "$repo" show -s --format=%ct "$commit")" "$app_id" \
	| pigz -11 -b 16384 -n -m > "$archive"

bytes=$(stat -c %s "$archive")
echo "$archive: $bytes bytes (limit $max_bytes)"
[ "$bytes" -le "$max_bytes" ] || { echo "The archive exceeds the App Store size limit" >&2; exit 1; }
sha256sum "$archive"
