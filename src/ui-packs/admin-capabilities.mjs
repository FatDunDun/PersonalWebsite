export const SHARED_SETTINGS_FIELD_PATHS = Object.freeze({
  "site.logoText": "site.logoText",
  "site.name": "site.name",
  "site.author": "site.author",
  "site.title": "site.title",
  "site.description": "site.description",
  "site.footerNote": "site.footerNote",
  "home.badge": "home.badge",
  "home.headline": "home.headline",
  "home.intro": "home.intro",
  "home.primaryButton.label": "home.primaryButton.label",
  "home.primaryButton.href": "home.primaryButton.href",
  "home.secondaryButton.label": "home.secondaryButton.label",
  "home.secondaryButton.href": "home.secondaryButton.href",
  "home.codePath": "home.codePath",
  "home.codeFile": "home.codeFile",
  codeLinesText: "home.codeLines",
  "home.marginKicker": "home.marginKicker",
  "home.marginNumber": "home.marginNumber",
  "home.marginTitle": "home.marginTitle",
  "home.marginDescription": "home.marginDescription",
  "anniversary.label": "anniversary.label",
  "anniversary.title": "anniversary.title",
  "anniversary.startAt": "anniversary.startAt",
  navText: "nav",
  "pages.articles.kicker": "pages.articles.kicker",
  "pages.articles.title": "pages.articles.title",
  "pages.articles.description": "pages.articles.description",
  "pages.gallery.kicker": "pages.gallery.kicker",
  "pages.gallery.title": "pages.gallery.title",
  "pages.gallery.description": "pages.gallery.description",
  "pages.videos.kicker": "pages.videos.kicker",
  "pages.videos.title": "pages.videos.title",
  "pages.videos.description": "pages.videos.description",
  "pages.recommendations.kicker": "pages.recommendations.kicker",
  "pages.recommendations.title": "pages.recommendations.title",
  "pages.recommendations.description": "pages.recommendations.description",
  "pages.about.kicker": "pages.about.kicker",
  "pages.about.title": "pages.about.title",
  "pages.about.description": "pages.about.description",
  "pages.about.image": "pages.about.image",
  "pages.about.imageAlt": "pages.about.imageAlt",
  "pages.about.role": "pages.about.role",
  "pages.about.company": "pages.about.company",
  "pages.about.email": "pages.about.email",
  "pages.about.location": "pages.about.location",
  aboutSummaryText: "pages.about.summary",
  aboutFocusText: "pages.about.focus",
  aboutLinksText: "pages.about.links",
});

const emptySharedSettingsFields = Object.freeze([]);

export const sharedSettingsStoragePath = (key) =>
  Object.prototype.hasOwnProperty.call(SHARED_SETTINGS_FIELD_PATHS, key)
    ? SHARED_SETTINGS_FIELD_PATHS[key]
    : undefined;

export const supportedSharedSettingsFields = (preset) =>
  Array.isArray(preset?.sharedSettingsFields)
    ? preset.sharedSettingsFields
    : emptySharedSettingsFields;

export const isSharedSettingsFieldSupported = (preset, key) =>
  Boolean(sharedSettingsStoragePath(key)) &&
  supportedSharedSettingsFields(preset).includes(key);

export const validateSharedSettingsFields = (fields) => {
  if (!Array.isArray(fields)) return "必须显式声明 sharedSettingsFields 数组";

  const seen = new Set();
  for (const key of fields) {
    if (typeof key !== "string" || !sharedSettingsStoragePath(key)) {
      return `未知的共享管理字段：${String(key)}`;
    }
    if (seen.has(key)) return `重复的共享管理字段：${key}`;
    seen.add(key);
  }
  return "";
};
