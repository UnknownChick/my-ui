# Changelog

## 0.1.0-beta.1 - 2026-12-16

First tagged beta of the My UI Sass library and JavaScript components.

### Fixed

- Keep component instances independent per class, including when components share an element.
- Preserve the initialization side effects of `myui/auto` in production bundles.
- Allow the required dependency build scripts during pnpm installs.

### Verification

- Added consumer bundling and shared-element regression tests.
