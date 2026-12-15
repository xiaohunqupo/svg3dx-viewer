import { describe, expect, it } from "vitest";
import {
  VIEWER_UI_STORAGE_KEY,
  loadPersistedViewerUi,
  persistedViewerUiFromState,
  savePersistedViewerUi,
} from "../src/viewerUiPersistence.js";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    raw: map,
  };
}

describe("viewerUiPersistence", () => {
  it("round-trips a high preset snapshot", () => {
    const storage = memoryStorage();
    const snap = persistedViewerUiFromState({
      quality: "high",
      antialias: 8,
      anisotropy: 16,
      environment: true,
      pixelRatio: 2,
    });
    savePersistedViewerUi(snap, storage);
    expect(storage.raw.get(VIEWER_UI_STORAGE_KEY)).toContain('"high"');
    expect(loadPersistedViewerUi(storage)).toEqual(snap);
  });

  it("round-trips custom knobs", () => {
    const storage = memoryStorage();
    const snap = persistedViewerUiFromState({
      quality: "custom",
      antialias: 2,
      anisotropy: 4,
      environment: false,
      pixelRatio: 1.25,
    });
    savePersistedViewerUi(snap, storage);
    expect(loadPersistedViewerUi(storage)).toEqual(snap);
  });

  it("rejects corrupt payloads", () => {
    const storage = memoryStorage({
      [VIEWER_UI_STORAGE_KEY]: '{"quality":"ultra","antialias":8}',
    });
    expect(loadPersistedViewerUi(storage)).toBeNull();
  });

  it("returns null when storage is unavailable", () => {
    expect(loadPersistedViewerUi(null)).toBeNull();
    savePersistedViewerUi(
      {
        quality: "high",
        antialias: 8,
        anisotropy: 16,
        environment: true,
        pixelRatio: 2,
      },
      null
    );
  });
});
