/** Viewer overlay chrome locale (independent of host app i18n). */

export type ViewerLocale = "zh" | "en";

export interface ChromeStrings {
  model: string;
  params: string;
  display: string;
  annotations: string;
  labels: string;
  dimensions: string;
  plates: string;
  kernel: string;
  svg3dx: string;
  gltfClipPlay: string;
  gltfClipPause: string;
  gltfModeSolid: string;
  gltfModeWireframe: string;
  gltfModeHiddenLine: string;
  noEditableParams: string;
  paramsCount: (n: number) => string;
  /** Param row driven by s3dx:animate (playing) — click to pause. */
  paramAnimatedPlay: string;
  /** Param row driven by s3dx:animate (paused) — click to play. */
  paramAnimatedPause: string;
  /** Param row pinned over an animation track — click to clear. */
  paramPinnedOverAnim: string;
  settings: string;
  settingsButton: string;
  modelBar: string;
  paramsBar: string;
  viewHelper: string;
  axesHelper: string;
  planeHelper: string;
  operationHints: string;
  quality: string;
  qualityAuto: string;
  qualityLow: string;
  qualityMedium: string;
  qualityHigh: string;
  qualityCustom: string;
  antialias: string;
  antialiasNone: string;
  antialiasNx: (n: number) => string;
  anisotropy: string;
  anisotropyOff: string;
  anisotropyNx: (n: number) => string;
  /** RoomEnvironment IBL for MeshPhysicalMaterial. */
  environment: string;
  /** Drawing-buffer scale vs CSS size (1 = native CSS pixels). */
  pixelRatio: string;
  pixelRatioNx: (n: number) => string;
  /** First-person walk hint strip (hold RMB). */
  walkGravity: string;
  walkFly: string;
  walkForward: string;
  walkLeft: string;
  walkBack: string;
  walkRight: string;
  walkDown: string;
  walkUp: string;
  walkSpeed: string;
  walkJump: string;
  walkLook: string;
  walkSpaceKey: string;
  walkMouseKey: string;
}

const ZH: ChromeStrings = {
  model: "模型",
  params: "参数",
  display: "显示",
  annotations: "标注",
  labels: "标签",
  dimensions: "尺寸",
  plates: "文字牌",
  kernel: "内核",
  svg3dx: "svg3dx",
  gltfClipPlay: "播放片段",
  gltfClipPause: "暂停片段",
  gltfModeSolid: "实体",
  gltfModeWireframe: "线框",
  gltfModeHiddenLine: "隐藏线",
  noEditableParams: "无可编辑参数",
  paramsCount: (n) => `${n} 个参数`,
  paramAnimatedPlay: "动画播放中 — 点击暂停",
  paramAnimatedPause: "动画已暂停 — 点击播放",
  paramPinnedOverAnim: "已覆盖动画 — 点击取消覆盖",
  settings: "设置",
  settingsButton: "显示设置按键",
  modelBar: "显示模型列表",
  paramsBar: "显示参数列表",
  viewHelper: "显示 ViewHelper",
  axesHelper: "显示坐标轴",
  planeHelper: "显示网格",
  operationHints: "操作提示",
  quality: "画质",
  qualityAuto: "自动",
  qualityLow: "低",
  qualityMedium: "中",
  qualityHigh: "高",
  qualityCustom: "自定义",
  antialias: "抗锯齿",
  antialiasNone: "无",
  antialiasNx: (n) => `${n}x`,
  anisotropy: "各向异性",
  anisotropyOff: "关",
  anisotropyNx: (n) => `${n}x`,
  environment: "环境光照",
  pixelRatio: "分辨率",
  pixelRatioNx: (n) => `${n}x`,
  walkGravity: "重力",
  walkFly: "飞行",
  walkForward: "前进",
  walkLeft: "左移",
  walkBack: "后退",
  walkRight: "右移",
  walkDown: "下降",
  walkUp: "上升",
  walkSpeed: "速度",
  walkJump: "跳跃",
  walkLook: "调整方向",
  walkSpaceKey: "空格",
  walkMouseKey: "鼠标",
};

const EN: ChromeStrings = {
  model: "Model",
  params: "Params",
  display: "Display",
  annotations: "Annotate",
  labels: "Labels",
  dimensions: "Dimensions",
  plates: "Plates",
  kernel: "Kernel",
  svg3dx: "svg3dx",
  gltfClipPlay: "Play clip",
  gltfClipPause: "Pause clip",
  gltfModeSolid: "Solid",
  gltfModeWireframe: "Wireframe",
  gltfModeHiddenLine: "Hidden line",
  noEditableParams: "No editable params",
  paramsCount: (n) => `${n} param${n === 1 ? "" : "s"}`,
  paramAnimatedPlay: "Animating — click to pause",
  paramAnimatedPause: "Paused — click to play",
  paramPinnedOverAnim: "Overriding animation — click to clear",
  settings: "Settings",
  settingsButton: "Show settings button",
  modelBar: "Show model list",
  paramsBar: "Show params list",
  viewHelper: "Show ViewHelper",
  axesHelper: "Show Axis",
  planeHelper: "Show grid",
  operationHints: "Control hints",
  quality: "Quality",
  qualityAuto: "Auto",
  qualityLow: "Low",
  qualityMedium: "Medium",
  qualityHigh: "High",
  qualityCustom: "Custom",
  antialias: "Antialias",
  antialiasNone: "None",
  antialiasNx: (n) => `${n}x`,
  anisotropy: "Anisotropy",
  anisotropyOff: "Off",
  anisotropyNx: (n) => `${n}x`,
  environment: "Environment light",
  pixelRatio: "Resolution",
  pixelRatioNx: (n) => `${n}x`,
  walkGravity: "Gravity",
  walkFly: "Fly",
  walkForward: "Forward",
  walkLeft: "Left",
  walkBack: "Back",
  walkRight: "Right",
  walkDown: "Down",
  walkUp: "Up",
  walkSpeed: "Speed",
  walkJump: "Jump",
  walkLook: "Look",
  walkSpaceKey: "Space",
  walkMouseKey: "Mouse",
};

export function chromeStrings(locale: ViewerLocale): ChromeStrings {
  return locale === "zh" ? ZH : EN;
}

/** Browser UI language → zh / en. */
export function detectViewerLocale(): ViewerLocale {
  if (typeof navigator === "undefined") return "en";
  const tags = [...(navigator.languages ?? []), navigator.language].filter(
    Boolean
  );
  for (const tag of tags) {
    if (/^zh\b/i.test(tag.trim())) return "zh";
  }
  return "en";
}
