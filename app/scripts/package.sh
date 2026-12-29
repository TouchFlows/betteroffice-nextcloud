#!/usr/bin/env bash
# Builds the App Store archive of a commit (default: HEAD) in app/build/.
# Works on an export of the commit, so uncommitted files never end up in it.
# Signs it with SIGNING_KEY and SIGNING_CERT, in a container without network access.
set -euo pipefail

app_id=touchflows_betteroffice
max_bytes=$((30 * 1024 * 1024)) # MAX_DOWNLOAD_SIZE in nextcloud/appstore
signing_image=nextcloud:34.0.3
key=$(realpath "${SIGNING_KEY:-$HOME/.config/nextcloud/signing/$app_id.key}")
cert=$(realpath "${SIGNING_CERT:-${key%.key}.crt}")

command -v pigz >/dev/null || { echo "pigz is required: gzip -9 exceeds the App Store size limit" >&2; exit 1; }
command -v docker >/dev/null || { echo "docker is required: occ signs the app in $signing_image" >&2; exit 1; }
[ -r "$key" ] && [ -r "$cert" ] || { echo "Signing needs $key and $cert" >&2; exit 1; }
key_public=$(openssl pkey -in "$key" -pubout)
[ "$(openssl x509 -in "$cert" -noout -pubkey)" = "$key_public" ] || { echo "$cert was not issued for $key" >&2; exit 1; }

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

# check-app also succeeds when there is no signature, hence the test between the two.
docker run --rm --network none --entrypoint sh -w /usr/src/nextcloud \
	-v "$work/$app_id:/app" -v "$key:/signing/app.key:ro" -v "$cert:/signing/app.crt:ro" \
	"$signing_image" -ec "
		php occ --no-warnings integrity:sign-app --path=/app --privateKey=/signing/app.key --certificate=/signing/app.crt
		test -s /app/appinfo/signature.json
		php occ --no-warnings integrity:check-app -v --path=/app $app_id
	"

mkdir -p "$repo/app/build"
archive="$repo/app/build/$app_id-$version.tar.gz"
tar cf - -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' \
	--mtime="@$(git -C "$repo" show -s --format=%ct "$commit")" "$app_id" \
	| pigz -11 -b 16384 -n -m > "$archive"

bytes=$(stat -c %s "$archive")
echo "$archive: $bytes bytes (limit $max_bytes)"
[ "$bytes" -le "$max_bytes" ] || { echo "The archive exceeds the App Store size limit" >&2; exit 1; }
sha256sum "$archive"

# The App Store asks for this signature of the archive when a release is submitted.
openssl dgst -sha512 -sign "$key" "$archive" | openssl base64 -A > "$archive.sig"
echo "App Store signature: $archive.sig"
