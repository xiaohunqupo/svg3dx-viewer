Draco glTF decoder copied from three.js (`examples/jsm/libs/draco/gltf`).

The viewer resolves these files relative to its own module URL. three's `DRACO_GLTF_CONFIG` breaks under Vite dependency prebundling, which rewrites that URL onto a path that serves the app HTML instead of the wasm.
