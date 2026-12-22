<p align="center">
  <img src="assets/title.png" alt="svg 3dx viewer" width="360"/>
</p>

# svg3dx-viewer

[中文](README.zh-CN.md) | English

Embeddable **viewer component** for svg3dx: render parametric 3D recipes in a page and expose an editable external-params panel. Kept deliberately light — click-to-select / highlight and other editor interactions are layered by the host (e.g. studio's `interact`).

## Related libraries

| Repository | Role |
|------------|------|
| [svg3dx](https://github.com/xiaohunqupo/svg3dx) | Format specification and samples |
| [svg3dx-core](https://github.com/xiaohunqupo/svg3dx-core) | Parse / evaluate engine (WASM) |
| **svg3dx-viewer** (this repo) | Embeddable viewer component |
| [svg3dx-studio](https://github.com/xiaohunqupo/svg3dx-studio) | svg3dx editor |

## Install

```bash
npm install svg3dx-viewer three
```

Peer: `three >= 0.160.0`. Runtime WASM comes from dependency `svg3dx-ffi-wasm`. Bundlers need WASM support (e.g. Vite + `vite-plugin-wasm`).

## Develop

Sibling checkouts of `svg3dx-core`, `svg3dx` (samples), and this repo:

```powershell
cd ..\svg3dx-core
.\scripts\build-release.ps1   # or at least wasm-pack → pkg/

cd ..\svg3dx-viewer
npm install
npm test                      # vitest unit tests (no wasm required)
npm run dev                   # examples/embed
```

## CI

GitHub Actions (`.github/workflows/ci.yml`) on `main` / PR:

1. Checkout sibling `svg3dx-core` + `svg3dx`
2. `npm test` (Vitest unit tests)
3. `wasm-pack` → core `pkg/`
4. `tsc` library build + Vite embed example
5. Upload `dist` / `examples/embed-dist` artifacts

## Embedding

```ts
import { createViewer } from "svg3dx-viewer";

const viewer = await createViewer(document.getElementById("view")!, {
  paramsEl: document.getElementById("params")!,
});
await viewer.loadSvg(svgText);
viewer.setParams({ H: 120 }); // only direct :root literals are accepted
await viewer.loadGltf(glbUrlOrBlob, { clip: "Walk" }); // empty clip = bind pose
```

API: `createViewer` / `loadSvg` / `loadGltf` / `listGltfClips` / `setParams` / `getParams` / `setModel` / `ParamPanel`.

`listGltfClips()` returns clip names from every hydrated instance. Pass a tree or defs path to list only that node's asset.

`loadGltf` opens a standalone `.glb` / `.gltf` (URL, `Blob`, or `File`). A later `loadSvg` returns to document mode. Draco and meshopt decode are viewer extensions and load on first use.

Animation (draft 0.2 SMIL-shaped subset): documents with `<s3dx:animate>` / `<s3dx:animateTransform>` auto-play after `loadSvg`. `s3dx:gltf` `clip` plays a named asset clip in this viewer; omitted or empty `clip` shows the bind pose. Controls: `setAnimationPlaying` / `getAnimationPlaying` / `resetAnimationClock` / `hasDocumentAnimations`.

Viewport chrome is toggleable (on by default):

- `modelBar` — top-left Model dropdown
- `paramsBar` — collapsible Params under Model (edits re-evaluate immediately)
- `viewHelper` — top-right orientation gizmo
- `viewHelperMarginTop` — CSS px inset under the settings gear (default `12`; `0` = flush)

Chrome CSS is scoped under `.svg3dx-viewer-root`, which `createViewer` creates **inside** the host container (not on the container itself). Theme via `--svg3dx-chrome-*` (studio maps these to TDesign `--td-*`); viewer does not ship TDesign.

### Embedding notes

- The mount node is yours: change `className`, `visibility`, or `display` freely. Vue/React class patches will not strip chrome styles.
- `visibility:hidden` / `display:none` warm-up is supported. When the host (or an ancestor) becomes presented again, the viewer resizes and redraws so the WebGL buffer is not left blank.
- Loading skeletons / overlays are optional and host-owned; stack them above the mount node if you want.
- Set `--svg3dx-chrome-*` on the mount node or any ancestor.

## License

MIT OR MulanPSL-2.0.
