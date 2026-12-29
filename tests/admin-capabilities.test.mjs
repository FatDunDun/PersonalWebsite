import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { uiPresetCatalog } from "../src/ui-packs/catalog.mjs";
import {
  SHARED_SETTINGS_FIELD_PATHS,
  sharedSettingsStoragePath,
  supportedSharedSettingsFields,
  isSharedSettingsFieldSupported,
  validateSharedSettingsFields,
} from "../src/ui-packs/admin-capabilities.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const adminSource = read("src/pages/silent-orbit-7429/index.astro");
const controlKeys = [...new Set(
  [...adminSource.matchAll(/data-settings-field="([^"]+)"/g)].map((match) => match[1]),
)];
const allKeys = Object.keys(SHARED_SETTINGS_FIELD_PATHS);
assert.equal(controlKeys.length, 48, "The shared form inventory must be reviewed when its controls change");
assert.deepEqual([...allKeys].sort(), [...controlKeys].sort(), "Capabilities must cover every real shared control");

const aliases = {
  navText: "nav",
  codeLinesText: "home.codeLines",
  aboutSummaryText: "pages.about.summary",
  aboutFocusText: "pages.about.focus",
  aboutLinksText: "pages.about.links",
};
for (const key of controlKeys) {
  assert.equal(sharedSettingsStoragePath(key), aliases[key] || key, `Unexpected storage path for ${key}`);
}
for (const unknown of ["unknown", "", "__proto__", "constructor"]) {
  assert.equal(sharedSettingsStoragePath(unknown), undefined);
  assert.equal(isSharedSettingsFieldSupported({ sharedSettingsFields: [unknown] }, unknown), false);
}
for (const fields of [undefined, null, {}, "site.author", [""], ["unknown"], ["site.author", "site.author"]]) {
  assert.ok(validateSharedSettingsFields(fields), "Missing, unknown or duplicate declarations must be rejected");
}
assert.equal(validateSharedSettingsFields([]), "", "An explicitly private-only future pack may support no shared fields");
assert.deepEqual(supportedSharedSettingsFields(undefined), []);
assert.equal(isSharedSettingsFieldSupported(undefined, "site.author"), false);

const ctaKeys = [
  "home.primaryButton.label", "home.primaryButton.href",
  "home.secondaryButton.label", "home.secondaryButton.href",
];
const unusedByAll = ["home.codeFile", "home.marginNumber"];
const expectedFields = {
  classic: allKeys.filter((key) => ![...unusedByAll, ...ctaKeys].includes(key)),
  editorial: allKeys.filter((key) => !unusedByAll.includes(key)),
  windborne: allKeys.filter((key) =>
    !["site.logoText", "site.name", "codeLinesText"].includes(key) &&
    !key.startsWith("home.") && !key.startsWith("anniversary.")),
  aperture: allKeys.filter((key) =>
    !["site.logoText", "site.name", "codeLinesText"].includes(key) &&
    !key.startsWith("home.") && !key.startsWith("anniversary.")),
};
const expectedCounts = { classic: 42, editorial: 46, aperture: 29, windborne: 29 };
for (const preset of uiPresetCatalog) {
  assert.equal(validateSharedSettingsFields(preset.sharedSettingsFields), "", `${preset.id} needs a valid explicit declaration`);
  assert.equal(preset.sharedSettingsFields.length, expectedCounts[preset.id]);
  assert.deepEqual([...supportedSharedSettingsFields(preset)].sort(), [...expectedFields[preset.id]].sort());
  const packAdmin = await import(new URL(`../${preset.directory}/admin.mjs`, import.meta.url));
  assert.equal(preset.sharedSettingsFields, packAdmin.sharedSettingsFields, "Catalog must use the pack-owned declaration");
  for (const key of controlKeys) {
    assert.equal(isSharedSettingsFieldSupported(preset, key), expectedFields[preset.id].includes(key));
  }
  const home = read(`${preset.directory}/pages/Home.astro`);
  assert.ok(!home.includes("homeConfig.codeFile") && !home.includes("homeConfig.marginNumber"));
}

// Check the audited distinction against the rendering templates, not just two copies of a field list.
const classicHome = read("src/ui-packs/classic-a/pages/Home.astro");
const editorialHome = read("src/ui-packs/warm-editorial-b/pages/Home.astro");
const apertureHome = read("src/ui-packs/aperture-c/pages/Home.astro");
assert.ok(!classicHome.includes("homeConfig.primaryButton") && !classicHome.includes("homeConfig.secondaryButton"));
for (const [button, alias] of [["primaryButton", "primaryCta"], ["secondaryButton", "secondaryCta"]]) {
  assert.ok(editorialHome.includes(`const ${alias} = homeConfig.${button}`));
  assert.ok(editorialHome.includes(`{${alias}.label}`));
  assert.ok(editorialHome.includes(`resolveCtaLink(${alias}.href)`));
}
assert.ok(!apertureHome.includes("homeConfig") && !apertureHome.includes("anniversaryConfig"));
const apertureHeader = read("src/ui-packs/aperture-c/components/Header.astro");
assert.ok(!apertureHeader.includes("siteConfig.logoText"));
assert.ok(apertureHeader.includes("siteConfig.author || siteConfig.name"), "C name is only a fallback, not an independent editable brand");
assert.ok(read("src/layouts/BaseLayout.astro").includes("description = siteConfig.description"));
assert.ok(read("src/pages/index.astro").includes("description={siteConfig.description}"));
assert.ok(isSharedSettingsFieldSupported(uiPresetCatalog.find((preset) => preset.id === "aperture"), "site.description"), "SEO-only fields still have a real effect");

// Execute the browser's actual functions with plain field objects: no credentials, network or live writes.
const declaration = (name) => {
  const prefix = `      const ${name} =`;
  const start = adminSource.indexOf(prefix);
  assert.ok(start >= 0, `Expected the admin function ${name}`);
  const next = adminSource.indexOf("\n      const ", start + prefix.length);
  assert.ok(next > start, `Expected a declaration boundary after ${name}`);
  return adminSource.slice(start, next);
};
const settingsMatch = read("src/data/siteSettings.ts").match(/export\s+const\s+siteSettings\s*=\s*([\s\S]*);\s*$/);
assert.ok(settingsMatch);
const savedSettings = JSON.parse(settingsMatch[1]);
const clone = (value) => JSON.parse(JSON.stringify(value));
const getByPath = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);
const setByPath = (object, path, value) => {
  const keys = path.split(".");
  let target = object;
  for (const key of keys.slice(0, -1)) target = target[key] ||= {};
  target[keys.at(-1)] = value;
};

const createHarness = (presetId = "aperture") => {
  const settings = clone(savedSettings);
  settings.home.codeLines = [];
  settings.home.headline = "";
  settings.futureSharedNode = { retained: "KEEP_UNKNOWN_FIELDS" };
  const state = { settings, uiAppearancePreset: presetId, sharedSettingsDirty: false, uiAppearanceDirty: false };
  const fields = controlKeys.map((key) => {
    const label = { textContent: key, dataset: { settingDefaultLabel: key } };
    const control = { hidden: false, querySelector: () => label };
    return { dataset: { settingsField: key }, value: "", disabled: false, closest: () => control, control, label };
  });
  const selector = { value: presetId };
  const editingSelector = { value: presetId };
  const rendered = [];
  const groups = ["site.", "home.", "anniversary.", "pages.about."]
    .map((prefix) => ({ hidden: false, querySelectorAll: () => fields.filter((field) => field.dataset.settingsField.startsWith(prefix)) }));
  const panels = uiPresetCatalog.map((preset) => ({ dataset: { uiAppearancePanel: preset.id }, hidden: false }));
  const context = vm.createContext({
    state,
    settingsFields: fields,
    INITIAL_DATA: { settings, currentBuildPreset: presetId },
    clone, getByPath, setByPath,
    uiPresetIds: new Set(uiPresetCatalog.map((preset) => preset.id)),
    uiAppearanceSelect: selector,
    editingUiSelect: editingSelector,
    uiPresetCatalogEntry: (id) => uiPresetCatalog.find((preset) => preset.id === id),
    isSharedSettingsFieldSupported,
    sharedSettingsStoragePath,
    $: () => null,
    $$: (query) => {
      if (query === "[data-shared-settings-group]") return groups;
      if (query === "[data-ui-appearance-panel]") { rendered.push("appearance"); return panels; }
      throw new Error(`Unexpected DOM query: ${query}`);
    },
  });
  const functions = [
    "stringifyNavText", "stringifyCodeLines", "stringifyTextList", "stringifyAboutLinks",
    "parseNavText", "parseCodeLines", "parseTextList", "parseAboutLinks",
    "sharedSettingsFieldValue", "sharedSettingsInputIsDirty", "sharedSettingsInputsAreDirty",
    "supportedSettingsFields", "renderSharedSettingsVisibility", "renderUiAppearanceEditor",
    "collectSettings", "selectUiAppearancePreset",
  ];
  vm.runInContext(`${functions.map(declaration).join("\n")}\nglobalThis.subject = { ${functions.join(", ")} };`, context);
  for (const field of fields) field.value = String(context.subject.sharedSettingsFieldValue(settings, field.dataset.settingsField));
  return { state, fields, selector, editingSelector, rendered, groups, panels, subject: context.subject };
};

const c = createHarness();
const cPreset = uiPresetCatalog.find((preset) => preset.id === "aperture");
c.subject.renderUiAppearanceEditor();
assert.equal(c.subject.supportedSettingsFields().length, 29);
assert.equal(c.groups[1].hidden, true, "An unsupported home group must disappear");
assert.equal(c.groups[2].hidden, true, "An unsupported anniversary group must disappear");
assert.equal(c.groups[3].hidden, false, "The supported about group must remain accessible");
assert.equal(c.fields.find((field) => field.dataset.settingsField === "site.description").label.textContent, "首页 SEO 描述");
for (const field of c.fields) {
  const supported = isSharedSettingsFieldSupported(cPreset, field.dataset.settingsField);
  assert.equal(field.control.hidden, !supported);
  assert.equal(field.disabled, !supported);
  if (!supported) field.value = `HIDDEN_DIRTY_${field.dataset.settingsField}`;
}
assert.equal(c.subject.sharedSettingsInputsAreDirty(), false, "Hidden fields must not make C's supported shared form dirty");
const before = clone(c.state.settings);
const note = c.fields.find((field) => field.dataset.settingsField === "site.footerNote");
note.value = "  C footer update  ";
assert.equal(c.subject.sharedSettingsInputsAreDirty(), true);
const collected = c.subject.collectSettings();
assert.equal(collected.site.footerNote, "C footer update");
for (const [key, path] of Object.entries(SHARED_SETTINGS_FIELD_PATHS)) {
  if (!isSharedSettingsFieldSupported(cPreset, key)) assert.deepEqual(getByPath(collected, path), getByPath(before, path), `C save must preserve hidden ${path}`);
}
assert.deepEqual(collected.futureSharedNode, before.futureSharedNode);
assert.deepEqual(c.state.settings, before, "Collecting a draft must not mutate the saved baseline");
assert.deepEqual(collected.home.codeLines, [], "C must not repopulate an unrelated empty code card with defaults");

for (const dirtyKind of ["sharedSettingsDirty", "uiAppearanceDirty"]) {
  const h = createHarness();
  h.state[dirtyKind] = true;
  h.selector.value = "editorial";
  h.editingSelector.value = "editorial";
  const values = h.fields.map((field) => field.value);
  assert.throws(() => h.subject.selectUiAppearancePreset("editorial"), /未保存|保存|切换/);
  assert.equal(h.state.uiAppearancePreset, "aperture");
  assert.equal(h.selector.value, "aperture", "Blocked switching must restore the select control");
  assert.equal(h.editingSelector.value, "aperture", "Blocked switching must also restore the shared-settings selector");
  assert.deepEqual(h.fields.map((field) => field.value), values, "Blocked switching must retain all inputs");
  assert.equal(h.rendered.length, 1, "The real editor renderer must restore the existing target");
}
const switching = createHarness();
const values = switching.fields.map((field) => field.value);
const onlinePreset = switching.state.settings.ui.activePreset;
switching.selector.value = "editorial";
switching.subject.selectUiAppearancePreset("editorial");
assert.equal(switching.state.uiAppearancePreset, "editorial");
assert.equal(switching.selector.value, "editorial");
assert.equal(switching.editingSelector.value, "editorial");
assert.deepEqual(switching.fields.map((field) => field.value), values, "Changing the editor target must not erase inputs");
assert.equal(switching.state.settings.ui.activePreset, onlinePreset, "Changing editor capability scope must not deploy a theme");
assert.equal(switching.rendered.length, 1);

// B's real CTA fields must remain editable even though A and C intentionally omit them.
const editorial = createHarness("editorial");
editorial.fields.find((field) => field.dataset.settingsField === "home.primaryButton.label").value = "Read the edited journal";
editorial.fields.find((field) => field.dataset.settingsField === "home.primaryButton.href").value = "/articles/";
editorial.fields.find((field) => field.dataset.settingsField === "codeLinesText").value = "";
const editorialCollected = editorial.subject.collectSettings();
assert.equal(editorialCollected.home.primaryButton.label, "Read the edited journal");
assert.equal(editorialCollected.home.primaryButton.href, "/articles/");
assert.deepEqual(Array.from(editorialCollected.home.codeLines), [], "An explicitly emptied supported code card must stay empty");

const windborne = createHarness("windborne");
windborne.subject.renderUiAppearanceEditor();
assert.equal(windborne.subject.supportedSettingsFields().length, 29);
assert.equal(windborne.groups[1].hidden, true, "D must hide the unused shared home controls");
assert.equal(windborne.groups[2].hidden, true, "D must hide anniversary controls");
const windborneHome = read("src/ui-packs/windborne-d/pages/Home.astro");
assert.ok(!windborneHome.includes("homeConfig") && !windborneHome.includes("anniversaryConfig"));

console.log("admin capabilities checks passed (A 42, B 46, C 29, D 29; hidden-field preservation and dirty-switch guards)");
