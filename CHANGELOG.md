# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

`0.2.x` tracks svg3dx draft 0.2. The last number is the patch.

## [Unreleased]

## [0.2.27] - 2026-12-30

Depends on `svg3dx-ffi-wasm@^0.2.17`.

### Added

- `<s3dx:label>` plates and leaders, plus linear / diameter / radius / angle / arc dimensions; Labels and Dimensions toggles appear when the document contains those elements
- Label and dimension text is drawn as planar glyphs in the annotation local frame, posed by `s3dx:transform`; HTML plates stay optional and can be turned off without hiding the annotation text
- Dimension value text lies in the dimension-line or dimension-arc plane by default; `text-plane="local"` puts it back on the annotation local XY; `s3dx:transform` poses the whole dimension
- Dimension captions face the readable side of the dimension plane, reverse writing when that keeps the text upright, and sit on the outer side of the line or arc
- Annotation glyphs draw a readable face on both sides of the text plane
- Dimension captions can drive the external parameter named by `tag`
- Paper SVG export draws label and dimension text as in-model glyphs

### Changed

- Require `svg3dx-ffi-wasm@^0.2.17` (core 0.2.17: `<s3dx:label>`, `<s3dx:dimension>`, `text-plane`)

### Fixed

- Label plate transform is applied on the label node so the edit gizmo matches the text anchor; leader `from` / `via` convert into local space when the leader is rebuilt
- Label drag and serialize use the node world matrix and world position so local coordinates and leader endpoints stay consistent
- Selection highlight restore for labels and dimensions that share a line material: original color and `depthTest` are saved once and restored once, without recording the highlight accent as the original state

## [0.2.26] - 2026-12-24

Depends on `svg3dx-ffi-wasm@^0.2.16`.

### Added

- Section SVG `<text>` and positioned `<s3dx:text>` draw glyph faces from OTF/TTF outlines; document `<s3dx:font>` files load asynchronously, with host default Noto Sans SC when the requested family or glyph is missing
- Construct children (`extrude` / `revolve` / `loft` / `sweep`) consume the same holed glyph profiles

### Changed

- Paper SVG `<text>` uses Noto Sans SC outlines for Latin and CJK; the canvas label remains only when the default font file fails to load
- `<s3dx:text>` ignores `opacity`; glyph alpha is `fill` A times material color A
- Section SVG `<text>` and `<s3dx:text>` honor `dominant-baseline` together with `text-anchor` when placing `(x, y)`
- Paper SVG `<text>` honors `dominant-baseline` when placing the label on `y`
- Require `svg3dx-ffi-wasm@^0.2.16` (core 0.2.16: section text, `<s3dx:text>`, `<s3dx:font>`)

### Fixed

- Glyph outline rings are marked as sampled curves so loft does not densify every chord
- Nonzero glyph fill keeps solid islands inside holes, so characters such as 回, 日, and 国 retain their inner strokes
- SVG `<text>` whose characters are missing from the bundled Helvetiker outlines (including CJK) now draws with a system-font canvas label in the 3D view instead of `?` placeholders
- Font file loading uses non-literal Node imports so hosts that typecheck viewer sources do not need `@types/node`

## [0.2.25] - 2026-12-22

Depends on `svg3dx-ffi-wasm@^0.2.15`.

### Added

- Standalone glTF / GLB display via `loadGltf` / `listGltfClips`; document `s3dx:gltf` and file open share one loader
- Draco and meshopt decode for compressed glTF (decoder wasm stays lazy)
- Optional `clip` playback on hydrated `s3dx:gltf` instances; empty clip keeps the bind pose and demand-driven redraw
- Standalone glTF preview can switch solid / wireframe / hidden-line, and clip-only scenes get a play / pause control
- Playing glTF clips expose timeline time, duration, and seek so the animation tools can follow them

### Fixed

- Clearing or changing `clip` restores the bind pose instead of leaving the last animated frame
- Soft document updates keep `continuousRender` while a glTF clip is playing, and pause survives clip rebind
- Draco decoder files ship beside the viewer module, so Vite's dependency prebundle no longer points the wasm URL at the app HTML
- `listGltfClips(treePath)` returns clips for that glTF node rather than the whole scene
- Standalone glTF load dismisses the top progress line after the model is shown
- Animation timeline lists a playing glTF clip once, skipping the hidden defs copy Studio keeps for the defs view
- glTF timeline tracks include the `s3dx:gltf` element id when the node has one

### Changed

- Require `svg3dx-ffi-wasm@^0.2.15` (core 0.2.15: `s3dx:gltf` `clip` pass-through)

## [0.2.24] - 2026-12-21

Depends on `svg3dx-ffi-wasm@^0.2.14`.

### Fixed

- Solid loft end caps are built from the terminal skin rings (`±` path tangent when guided), so tilted authored section planes no longer leave a lip or a wrong hard edge
- Loft caps keep holes from section contours

## [0.2.23] - 2026-12-21

Depends on `svg3dx-ffi-wasm@^0.2.14`.

### Fixed

- Viewport stayed blank when `document.visibilityState` was `hidden` even though the canvas was on screen (embedded / IDE preview browsers). CSS `display` / `visibility` still skip discarded paints; tab hide/show redraws on reveal
- Playing animations stuttered (~4 Hz heartbeat) under the same false `document.hidden`; realtime paint now keys off CSS presentation and canvas intersection only
- Animation ticks sample CSS presentation once per frame (shared by the anim gate and paint) instead of walking ancestors twice

## [0.2.22] - 2026-12-19

Depends on `svg3dx-ffi-wasm@^0.2.14`.

### Added

- SVG section contours: holed profiles (`fill-rule`), open-curve stroke guides, and standalone `section` primitives
- Live construct for extrude / loft / revolve / sweep (`liveConstruct` module, `SVG3DX_CONSTRUCT_LIVE` on built objects)

### Changed

- Extrude / revolve / sweep end caps keep holes from section contours
- Solid generation moved into `buildConstructSolidParts`; open-curve lines use per-line materials with `svg3dxSectionOpenCurve` userData for safe dispose

### Fixed

- Browse-mode orbit wheel dolly: avoid OrbitControls lookAt flip when the camera crosses the target

## [0.2.21] - 2026-12-17

Depends on `svg3dx-ffi-wasm@^0.2.13`.

### Added

- `viewHelperMarginTop` option and `setViewHelperMarginTop` API

### Changed

- ViewHelper settings-gear top inset default reduced from full gear row (`40`) to `12` (regions may still overlap); hosts can override via `viewHelperMarginTop` / `setViewHelperMarginTop`

## [0.2.20] - 2026-12-17

Depends on `svg3dx-ffi-wasm@^0.2.13`.

### Fixed

- Soft `applySvg` (studio transform commit / style-param XML edits) re-parses via session reload and patches the scene incrementally instead of progressive `clear()`, removing the black flash / viewport-jump feel
- Empty `NodeChange` diffs from incremental updates keep the live scene (no `fromResult` wipe)

## [0.2.19] - 2026-12-17

Depends on `svg3dx-ffi-wasm@^0.2.12`.

### Fixed

- Stop continuous RAF and clear the animation heartbeat when a document has no SMIL animations, fixing an idle GPU leak after animated→static switches or reloads

## [0.2.18] - 2026-12-17

Depends on `svg3dx-ffi-wasm@^0.2.12`.

### Changed

- `createViewer` mounts an owned `.svg3dx-viewer-root` **inside** the host container (stage, chrome, progress). Hosts may rewrite the mount node's `className` without losing settings/params chrome CSS

### Fixed

- CSS hide/show (`visibility:hidden` / `display:none` on the container or an ancestor): skip discarded paints while hidden and automatically `resize` + redraw on reveal (IntersectionObserver alone cannot see `visibility:hidden`)
- First layout growth from ~0×0 forces a resize/redraw path so warm mounts that later gain size do not stay on a tiny RT

## [0.2.17] - 2026-12-16

Depends on `svg3dx-ffi-wasm@^0.2.12`.

### Added

- Nested `<s3dx:svg3dx>` recipes: parse nested docs into WASM, expose `EvaluationResult.nested` / `svg3dx_ref`, expand nested geometry in scene build (merged materials, remapped model refs), and sample nested root-/group-scoped animation params into WASM

### Fixed

- Demand-driven render loop: every scheduled `tick()` paints again. Idle savings only skip *scheduling* the next frame (not paint after `invalidate`), so selection outline, gizmo drag, param updates, and double-click camera moves redraw immediately
- ViewHelper + TransformControls overlays: composite in `OverlayScenesPass` before `OutputPass` (RT MSAA + linear alpha). Drawing them after OutputPass onto the canvas blended transparent gizmos in sRGB (washed / jagged). Supersedes the 0.2.16 “skip composer / canvas MSAA” note — the beauty path always stays on EffectComposer so opacity matches AA 0/2/4/8
- ViewHelper clears the settings-gear row (`marginTop` includes gear + frame border); HiDPI viewport restore no longer double-scales the OutputPass blit; EffectComposer initial / AA-rebuild targets stay CSS-sized so passes are not briefly allocated at `pixelRatio²`

## [0.2.16] - 2026-12-15

Depends on `svg3dx-ffi-wasm@^0.2.11`.

### Added

- Pause the 60fps anim loop when the canvas is hidden or (transform-only) targets are outside the camera frustum; catch up document time on a 250ms heartbeat / next invalidate. Param tracks still paint while the canvas is visible (they can affect any mesh)
- Pre-renderer GPU probe (`probeGpuQuality`, `QualityResolved`, `maxPixelRatioForAntialias`) so MSAA / power preference / pixel-ratio cap / IBL follow the quality preset
- In-place leaf updates for param / style / transform-only `NodeChange` (skip rebuilding top-level use/group)
- Persist display quality (画质 / AA / AF / PR / IBL) in `localStorage` so Browse → Edit remounts keep「高」etc. instead of resetting

### Changed

- Skip `EffectComposer` when no selection or post-FX; draw with canvas MSAA instead
- Lower AA / AF on low-end GPUs

### Fixed

- Re-resolve named presets after live GPU detect so probe/detect skew does not demote to「自定义」; ignore hover-wheel on quality selects
- Skip solids with non-positive length / diameter / radius / height (spec §3.2.2); no longer clamp zero cylinder / extrude length to a tiny mesh. Also skip `angle="0"` on sector-cylinder / torus / revolve. Cone `topDiameter="0"` tip remains allowed

## [0.2.15] - 2026-12-12

Depends on `svg3dx-ffi-wasm@^0.2.11`.

### Changed

- Guided loft path frames: interpolate vertex angle bisectors along gentle chord segments
- Ring positions and vertex normals share the same path frame; closed rings participate in path framing

### Added

- Loft path-normals unit tests (`tests/loft-path-normals.test.ts`)

## [0.2.14] - 2026-12-12

Depends on `svg3dx-ffi-wasm@^0.2.11`.

### Added

- CSG smoke tests (`tests/bool-csg.test.ts`)
- Vendored Helvetiker typeface (three dropped `examples/fonts`)

### Changed

- Require `svg3dx-ffi-wasm@^0.2.11` (core 0.2.11: `roxmltree` 0.21)
- `three@0.187` / `three-bvh-csg@^0.0.19`; allow `three-mesh-bvh@^0.10.1` (0.10 `bvhcast` triangle-index fix)
- SVG 2D default-font docs: coordinate mapping and authored SVG guidance

## [0.2.13] - 2026-12-11

Depends on `svg3dx-ffi-wasm@^0.2.10`.

### Added

- Group-scoped animation overrides via WASM `replaceScopedParams` / `setScopedParams`
- Loft/sweep `path` meshing; sweep/pipe fillet radius planning and safety checks
- Public WASM helpers: `optimizeXml`, `serializeXml`, `openSvg3dxz`, `openDocumentBytes`, `createSvg3dxzPackage`
- `seedParamsFromDeclared`, `pointsFromValue` / `flattenNumbers`, `parseSvgPath2D` / `parseSvgPathSubpaths2D`
- Vitest unit tests (`happy-dom`) and CI `npm test` before build

### Changed

- Require `svg3dx-ffi-wasm@^0.2.10` (core 0.2.10: scoped params, loft `path`)
- SVG 2D overlay covers more elements/attrs; bool operand handling and browse wheel delta normalization
- `resolveAttr` surfaces concrete error messages from WASM failures

## [0.2.12] - 2026-12-10

Depends on `svg3dx-ffi-wasm@^0.2.9`.

### Changed

- Require `svg3dx-ffi-wasm@^0.2.9` (core 0.2.9: prism known attrs)
- Prism mesh uses `sides` / `radius` / `height` (regular n-gon prism)

## [0.2.11] - 2026-12-10

Depends on `svg3dx-ffi-wasm@^0.2.8`.

### Added

- First-person walk browse mode with on-screen control hints (`WalkHintsOverlay`)
- Cone primitive geometry (`buildZAxisConeGeometry`) and crease-edge helpers (`creaseEdgesGeometry`, `applyModelDisplayMode`)
- Public exports: `pathToPoints`, `browseFitClipPlanes`, crease-edge APIs
- `leftChrome` top offset via CSS variable for host layout

### Changed

- Require `svg3dx-ffi-wasm@^0.2.8` (core 0.2.8: stable sibling `loop-*` node ids)
- Settings menu moves to the top-right
- Boolean CSG stamps result/operands and keeps operands for Studio drill-down
- Display-mode / material path uses `applyModelDisplayMode`; densify / arc sampling continuity tweaks
- Finite-value guards in viewer/scene/section/solids to avoid NaN camera and geometry paths

## [0.2.10] - 2026-12-08

Depends on `svg3dx-ffi-wasm@^0.2.7`.

### Changed

- Revolve profile normals: lift `(r,z)` plane normals into 3D with crease-aware vertex normals
- Loft ring densify supports soft edges; ring rotation matching keeps corner alignment across sections

## [0.2.9] - 2026-12-07

Depends on `svg3dx-ffi-wasm@^0.2.7`.

### Changed

- Require `svg3dx-ffi-wasm@^0.2.7` (core 0.2.7): expression-valued custom properties re-evaluate on `var()`, and cyclic custom properties error

## [0.2.8] - 2026-12-07

Depends on `svg3dx-ffi-wasm@^0.2.5`.

### Changed

- `createViewer` marks the host container with `.svg3dx-viewer-root`; chrome CSS is scoped under that class
- `ParamPanel` uses `--svg3dx-chrome-*` tokens (no hardcoded border hex); exports `VIEWER_ROOT_CLASS`

## [0.2.7] - 2026-12-07

Depends on `svg3dx-ffi-wasm@^0.2.5`.

### Added

- `PlaneHelperOptions` (`showScaleBar`) so section overlays can hide the world-plane scale bar
- Arc sampling helpers (`circumcenter3`, `SampleArcOptions`) for `form="three"` / segmented sweeps

### Changed

- `sampleArc` accepts options (prev-point continuity, segment count); path arc sampling uses them
- `buildLineGeometry` takes full line params (supports `form="length"` in addition to ends)
- `PlaneHelper` uses polygon offset + render order so the scale bar/labels occlude coplanar entity edges correctly

## [0.2.6] - 2026-12-05

Depends on `svg3dx-ffi-wasm@^0.2.5`.

### Added

- Quality presets (`auto` / `low` / `medium` / `high` / `custom`) with GPU-tier MSAA + anisotropy; host `setQuality` / anisotropy controls and SettingsBar UI
- Animation timing `ease` (`in` / `out` / `inOut`) around `calcMode` approach laws (aligned with core 0.2.5)
- `rebindAppearanceMaps` so deferred image textures refresh materials after load

### Fixed

- Relative glTF / asset URLs via `coerceAbsoluteBaseUrl`
- Sphere primitive requires a positive finite `radius` before meshing
- Plane helper scale bar stays in sync when the ground plane size changes (`syncScaleBar`)

### Changed

- Loft section rings use identity frames so `s3dx:transform` on profile sections positions loft height correctly
- `calcMode="sine"` weight matches core (\(1-\cos(\pi t/2)\))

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

[0.2.27]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.26...v0.2.27
[0.2.26]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.25...v0.2.26
[0.2.25]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.24...v0.2.25
[0.2.24]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.23...v0.2.24
[0.2.23]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.22...v0.2.23
[0.2.22]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.21...v0.2.22
[0.2.21]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.20...v0.2.21
[0.2.20]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.19...v0.2.20
[0.2.19]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.18...v0.2.19
[0.2.18]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.17...v0.2.18
[0.2.17]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.16...v0.2.17
[0.2.16]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.15...v0.2.16
[0.2.15]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.14...v0.2.15
[0.2.14]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.13...v0.2.14
[0.2.13]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.12...v0.2.13
[0.2.12]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.11...v0.2.12
[0.2.11]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.10...v0.2.11
[0.2.10]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.9...v0.2.10
[0.2.9]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.8...v0.2.9
[0.2.8]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/xiaohunqupo/svg3dx-viewer/compare/v0.1.2...v0.2.0
