export const sharedSettingsFields = Object.freeze([
  "site.author",
  "site.title",
  "site.description",
  "site.footerNote",
  "navText",
  "pages.articles.kicker",
  "pages.articles.title",
  "pages.articles.description",
  "pages.gallery.kicker",
  "pages.gallery.title",
  "pages.gallery.description",
  "pages.videos.kicker",
  "pages.videos.title",
  "pages.videos.description",
  "pages.recommendations.kicker",
  "pages.recommendations.title",
  "pages.recommendations.description",
  "pages.about.kicker",
  "pages.about.title",
  "pages.about.description",
  "pages.about.image",
  "pages.about.imageAlt",
  "pages.about.role",
  "pages.about.company",
  "pages.about.email",
  "pages.about.location",
  "aboutSummaryText",
  "aboutFocusText",
  "aboutLinksText",
]);

export const sharedSettingsLabels = Object.freeze({
  "site.description": "首页 SEO 描述",
});

export const appearanceFields = Object.freeze([
  Object.freeze({ path: "appearance.worldTitle", label: "世界名称", type: "text", maxLength: 16 }),
  Object.freeze({ path: "appearance.harborName", label: "车站地名", type: "text", maxLength: 12 }),
  Object.freeze({ path: "appearance.highlandName", label: "步道地名", type: "text", maxLength: 12 }),
  Object.freeze({ path: "appearance.welcome", label: "旅途短句", type: "textarea", maxLength: 80 }),
]);
