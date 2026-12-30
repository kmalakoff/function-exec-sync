# Changelog

## [2.3.4] - 2026-12-29

### Fixed

- Importing the ES module build from node -e, node -p or a script piped to Node no longer resolves files and dependencies from the current directory (or crashes); it now behaves as it does from a script file.

## [2.3.1] - 2026-11-16

### Changed

- Temporary files are written directly under `<temp folder>/<name>/`, without the extra subfolder per working directory.

## [2.3.0] - 2026-10-09

### Fixed

Preserve outer and nested Error messages, stacks, diagnostic fields, and own cause/errors fields across the child-process boundary. AggregateError values reconstruct as native aggregates where available and as local Error values retaining aggregate data on older Node versions. Absent fields remain distinct from fields explicitly set to undefined.
