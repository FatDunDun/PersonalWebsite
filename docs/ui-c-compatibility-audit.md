# UI C 与原项目兼容性检查

检查日期：2026-10-19。检查对象为本地工作树中的 UI C「日光之间」（`aperture`）。

## 结论

**UI C 能接入现有项目架构，继续使用原始内容源，但尚未达到原首页全部内容和功能的完整对等。**

现有文章、图集、项目、推荐及关于信息无需迁移。路由、内容集合、UI 包隔离、资源路径、SEO、评论标识和管理端配置契约均沿用原项目。检查发现并修复四处小型接入遗漏。原首页共享文案、按钮及纪念日计时仍未接入 C，这是明确的功能差异，不能用测试通过代替说明。

## 架构与内容结果

| 范围 | 结果与依据 |
| --- | --- |
| UI 注册与隔离 | C 的 catalog、manifest、contractVersion/settingsVersion 一致；通过 `@ui-pack` 选择实现，未改动 A/B。 |
| 稳定路由 | 使用现有 `src/pages` 入口，文章 slug、草稿过滤与 `CollectionEntry` 传参不变；A/B/C 各构建 10 个路由。 |
| 原始文章 | 两篇已发布 MDX 继续经 `render(post)` 输出，标题、简介、日期、更新日期、标签和正文结构可用；无需改写内容文件。 |
| 图集 | 使用共享 `galleryItems`，沿用 A/B 和管理端的 `/personal-photo/` 资源过滤规则；本轮未改动原始两张图集数据。 |
| 项目与推荐 | 继续读取共享数据；原始三个项目、两条推荐保留；隔离内容样例覆盖五种推荐类别。 |
| 视频 | 当前原始视频列表为空，空态保留；隔离样例验证视频 URL、controls、playsinline 和可选 poster 的 HTML 输出，未验证实际播放。 |
| 页面与个人信息 | 栏目文案与关于资料继续读取共享配置；导航遵循共享显隐与标签，页脚备注已补齐。 |
| 评论 | 沿用原 Waline 服务和文章路径标识；真实表单、已有表态计数及订阅链接可加载。本次没有提交评论或增加表态。 |
| 管理端 | C 的七个私有外观字段通过现有 catalog 动态注册；共享配置合并契约通过测试。原首页配置对 C 的展示例外见下节；没有进行远程保存验收。 |
| 资源与 SEO | 继续使用共享 `withBase`、`assetUrl`、`imageUrl`、`imageSrcSet` 和 BaseLayout；根路径与 `/PersonalWebsite/` 构建通过，canonical 检查通过。 |
| 部署选择 | 现有构建选择机制可选 C；兼容性检查时默认为 `classic`。后续按用户推送本版的要求，将默认切换为 `aperture`，由既有工作流构建部署。 |

## 本次修复

1. **文章详情忽略真实封面。** 改为优先渲染 `post.data.cover`，通过共享资源工具生成地址及响应式图片，并可打开原图；无封面时保留装饰回退。桌面封面 200×96，手机真实封面 160×80。
2. **页首“关于”写死。** 改为读取过滤后的共享导航项，遵循 `visible: false` 和自定义标签。
3. **页脚漏显备注。** 补齐 `siteConfig.footerNote`，按文本安全输出。
4. **禁用 JavaScript 后完整栏目不可达。** 增加基于共享导航的 `noscript` 入口。此回退覆盖浏览器禁用 JavaScript，不代表已覆盖启用 JavaScript 但模块下载失败的情况。

修复限于 C 的 `pages/ArticleDetail.astro`、`components/Header.astro`、`components/Footer.astro`、`content.css` 和 `shell.css`，保留已确认的首页与文章排版。

## 尚未对等的原首页功能

`src/ui-packs/aperture-c/pages/Home.astro` 使用 C 私有的 `ui.presets.aperture.appearance.chapters`，没有消费共享的 `homeConfig` 与 `anniversaryConfig`。

| 原配置 | C 当前表现 |
| --- | --- |
| `home.badge`、`headline`、`intro` | 原值保留，未显示；C 使用三章标题和短句。 |
| `home.primaryButton`、`secondaryButton` 的标签与链接 | 原值保留，未映射到 C 的章节入口。 |
| `home.codePath`、`codeFile`、`codeLines` | 原值保留，C 没有对应展示。 |
| `home.marginKicker`、`marginNumber`、`marginTitle`、`marginDescription` | 原值保留，C 没有对应展示。 |
| `anniversary.label`、`title`、`startAt` | 原值保留，C 未显示纪念日及实时计时。 |

**实际影响：管理页修改这些原首页字段后，C 首页不会随之变化。** 编辑 C 三章标题和短句，应使用 C 的私有外观字段。原数据没有删除，切回 A/B 不受本轮变更影响。

本轮保持用户已认可的 C 首页设计，没有为追求形式上的全覆盖而添加旧版全部模块。如果后续要求所有原首页能力均在 C 可见，需要为以上字段补充展示映射，并验证后台修改到前台展示的完整链路。

## 验证与证据

- `npm test`：现有 UI 隔离、设置契约、安全约束、管理媒体同步、页面文案、资源 URL、Worker、部署工作流及 UI 回归检查全部通过。
- `npm run build:ui-packs`：A/B/C 各 10 路由构建通过。
- `PUBLIC_BASE_PATH=/PersonalWebsite PUBLIC_SITE_URL=https://fatdundun.github.io UI_PRESET=aperture npm run build`：10 路由构建通过。
- `git diff --check`：通过。
- 隔离样例的 19 项基础检查全部通过：MDX 表达式、段落、引言、列表、表格、代码、h1–h4、正文图片、内联视频、更新日期、全部标签、草稿过滤、最小文章、列表封面、视频属性及 URL、可选 poster、五种推荐类别、canonical 和公共资源路径前缀。
- 四处修复对应观察项由 false 变为 true；共享首页标题与纪念日观察项仍为 false，已按实际结果列为差异。
- 浏览器实测 1440×1008 与 390×844：真实文章封面成功加载、正文无横向溢出，目录定位正常，页脚备注显示，Waline 真实表单及已有计数返回；error/warn 日志为空。截图已人工核对。

本地证据位于 `output/design-qa/compatibility/`（已被 Git 忽略）：

- `before-fixes.json`、`after-fixes.json`：修复前后检查结果。
- `check_fixture.py`、`fixture-root.txt`：隔离样例校验脚本及临时副本位置。
- `article-desktop.jpg`、`article-mobile.jpg`：修复后的真实浏览器截图。

隔离副本位于 `/private/tmp/personalwebsite-ui-c-compat-op7d6f8w`；样例只写入副本，没有覆盖原始内容，没有复制环境凭据。临时目录可能被系统清理，结果 JSON 和截图保存在工作树本地证据目录。

## 修改边界与验收限制

检查前已获取 `origin/main`，当前 `HEAD...origin/main` 为 `0 0`。工作树保留现有未提交的 C 开发改动。

原始 `src/content`、图集/视频/项目/推荐数据、A/B、公共路由、共享工具、BaseLayout、管理端、Workers、部署工作流及锁文件均无差异。共享 `siteSettings.ts` 新增 C 私有配置子树，原共享内容值未改动。兼容性检查完成后，按用户推送本版的要求，仅另将默认 UI 指针从 `classic` 改为 `aperture`。

19 项样例验证针对构建 HTML，不能等同于真实视频播放或线上验收。兼容性检查没有执行远程后台写入、线上部署或公开评论提交，也没有覆盖实体手机和全部操作系统/浏览器组合。后续推送触发的 GitHub Actions 构建和部署状态应单独核实。

本地预览：<http://127.0.0.1:4323/articles/hello-astro/>。

## 后续：管理字段按主题适配

按用户要求，管理页现已只显示各包实际使用的字段。C 不再显示本报告列出的原首页与纪念日配置，也隐藏未使用的 Logo 字母与独立网站名称；原值保留供其他包使用。A/B 的无效控件也已逐项清理。具体差异、保存保护和 128 项字段生效探针结果见 [主题管理字段说明](admin-theme-capabilities.md)。本报告上文的管理页缺口描述记录的是适配前状态。
