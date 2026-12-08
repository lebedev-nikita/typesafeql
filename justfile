[private]
default:
    @just --list --unsorted

# Install dependencies from the lockfile.
install:
    vp install --frozen-lockfile

# Format, lint and type-check, type-level tests included.
check: install
    vp check

# Apply formatting and safe lint fixes.
fix: install
    vp check --fix

# Run the tests.
test: install
    vp test run

# Find unused code, duplication and complexity.
fallow: install
    vp exec fallow

# Build the package into dist/.
build: install
    vp pack

# Pack the package as it would be published and check the tarball: only the files users need,
# then publint and Are the Types Wrong on its exports and types. Keeps the tarball at `tarball`
# when given, so that the release publishes exactly what was checked.
package tarball="": build
    #!/usr/bin/env bash
    set -euo pipefail
    out=$(mktemp -d)
    trap 'rm -rf "$out"' EXIT
    vp pm pack --out "$out/package.tgz" > /dev/null
    tar -tzf "$out/package.tgz"
    if tar -tzf "$out/package.tgz" | grep -Ev '^package/(package\.json|README\.md|LICENSE|dist/.+|skills/.+)$'; then
        echo "The files above do not belong in the package." >&2
        exit 1
    fi
    vp exec publint run "$out/package.tgz" --strict
    vp exec attw "$out/package.tgz" --profile esm-only
    if [ -n "{{ tarball }}" ]; then cp "$out/package.tgz" "{{ tarball }}"; fi

# Check the agent skill with TanStack Intent: structure, type-checked examples, synced metadata,
# recorded source reviews and the library version the skill claims.
skills: install
    vp exec intent maintainer check
    vp exec intent maintainer stale --check

# Every check CI runs.
ci: check test fallow build skills package
