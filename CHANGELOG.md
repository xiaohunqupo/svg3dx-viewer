# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

`0.2.x` tracks svg3dx draft 0.2. The last number is the patch.

## [Unreleased]

## [0.2.5] - 2026-12-03

Depends on `svg3dx-ffi-wasm@^0.2.4`.

### Added

- Document texture runtime (`textures.ts`): bake procedural `<s3dx:texture>` maps and load external images into Three.js materials
- Draft 0.2 PBR material scalars / texture maps (emissive, transmission, ior, clearcoat, occlusion, normalScale, `*Map` / `ormMap`)
- Host post-process controls: `setDepthOfField` (BokehPass) and `setFilmGrain` (optional document texture grain map)

## [0.2.4] - 2026-12-02

Depends on `svg3dx-ffi-wasm@^0.2.3`.

### Added

- `DocumentEvalSession.resolveAttr` / `createViewer().resolveAttr` — host-side attribute resolve in document-root param scope (for vendor metadata expressions)

## [0.2.3] - 2026-12-01

Depends on `svg3dx-ffi-wasm@^0.2.2`.

### Added

- Progressive document load: WASM session batching, `beginProgressiveBind` / `appendInstructions` / `finishProgressiveBind`, optional load-progress chrome (`showLoadProgress`), and host `onLoadPhase` hooks
- Soft / progress-aware session revalidation options on embed reload (`soft`, `showProgress`) instead of `fromAnimation`

### Fixed

- After incremental `extraDefs`, defs-world clones restore so touched groups match `finishProgressiveBind` visibility
- Animation binding prefers a visible object when several share a group id at the same depth (`findObjectsByGroupId`)

### Changed

- Draft 0.2 sample paths / namespace checks and relative asset path normalization

## [0.2.2] - 2026-11-30

Depends on `svg3dx-ffi-wasm@^0.2.1`.

### Fixed

- Boolean CSG no longer produces swiss-cheese meshes when hosts resolve `three-mesh-bvh@0.10+` (pin exact `0.9.18`; that peer is otherwise free to float on `>=0.6.6`)
- `:root` literal seeding accepts scientific notation (`1e-3`, `-2.5E+1`) per draft §2.4

### Changed

- `:root` param seeding treats CSS Values L4 math function calls (`min(` / `sin(` / …) as non-direct, matching core
- Sphere default mesh is `IcosahedronGeometry` detail 9 (near-uniform edges; similar triangle count to UV 32×32)

## [0.2.1] - 2026-11-27

Patch on the draft 0.2 line. Depends on `svg3dx-ffi-wasm@^0.2.0`, now resolved to 0.2.0 in the lockfile.

## [0.2.0] - 2026-11-27

Requires `svg3dx-ffi-wasm@0.2.0`.

### Added

- Draft 0.2 positioning points and `ref(#id)`
- SMIL-shaped animation playback in the embed viewer and params bar (play/pause, pinned params, clock updates without rebuilding the scene)

### Changed

- Positioning points are not drawn while browsing
- The 2D overlay skips both `urn:s3dx:draft:0.1` and `urn:s3dx:draft:0.2`, so 3D elements are not meshed as SVG

[0.2.5]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.1.2...v0.2.0
