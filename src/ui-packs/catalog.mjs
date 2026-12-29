import {
  appearanceFields as classicAppearanceFields,
  sharedSettingsFields as classicSharedSettingsFields,
  sharedSettingsLabels as classicSharedSettingsLabels,
} from "./classic-a/admin.mjs";
import {
  appearanceFields as editorialAppearanceFields,
  sharedSettingsFields as editorialSharedSettingsFields,
  sharedSettingsLabels as editorialSharedSettingsLabels,
} from "./warm-editorial-b/admin.mjs";
import {
  appearanceFields as apertureAppearanceFields,
  sharedSettingsFields as apertureSharedSettingsFields,
  sharedSettingsLabels as apertureSharedSettingsLabels,
} from "./aperture-c/admin.mjs";

import {
  appearanceFields as windborneAppearanceFields,
  sharedSettingsFields as windborneSharedSettingsFields,
  sharedSettingsLabels as windborneSharedSettingsLabels,
} from "./windborne-d/admin.mjs";

export const uiPresetCatalog = Object.freeze([
  Object.freeze({
    id: "classic",
    code: "A",
    label: "经典沉浸版",
    description: "保留最初的通透玻璃、全景背景与细腻动态。",
    directory: "src/ui-packs/classic-a",
    contractVersion: 1,
    settingsVersion: 1,
    appearanceFields: classicAppearanceFields,
    sharedSettingsFields: classicSharedSettingsFields,
    sharedSettingsLabels: classicSharedSettingsLabels,
  }),
  Object.freeze({
    id: "editorial",
    code: "B",
    label: "暖调编辑版",
    description: "以暖纸张、陶土、松绿和黄铜为基调的当前版本。",
    directory: "src/ui-packs/warm-editorial-b",
    contractVersion: 1,
    settingsVersion: 1,
    appearanceFields: editorialAppearanceFields,
    sharedSettingsFields: editorialSharedSettingsFields,
    sharedSettingsLabels: editorialSharedSettingsLabels,
  }),
  Object.freeze({
    id: "aperture",
    code: "C",
    label: "日光之间",
    description: "一处由日光、留白和细小开口组成的私人空间。",
    directory: "src/ui-packs/aperture-c",
    contractVersion: 1,
    settingsVersion: 1,
    appearanceFields: apertureAppearanceFields,
    sharedSettingsFields: apertureSharedSettingsFields,
    sharedSettingsLabels: apertureSharedSettingsLabels,
  }),
  Object.freeze({
    id: "windborne",
    code: "D",
    label: "晚风停靠站",
    description: "在晚风中的海边车站与潮间步道，自由漫游文字、影像和生活。",
    directory: "src/ui-packs/windborne-d",
    contractVersion: 1,
    settingsVersion: 1,
    appearanceFields: windborneAppearanceFields,
    sharedSettingsFields: windborneSharedSettingsFields,
    sharedSettingsLabels: windborneSharedSettingsLabels,
  }),
]);
