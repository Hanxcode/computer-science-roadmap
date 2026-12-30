# 06: 完成基于真实内容的首页与发现入口

**What to build:** 让首页展示已有真实内容的职业方向入口和推荐学习资源，导航只显示有内容的入口，并打通从首页到 Java 后端路线、知识点和学习资源的完整旅程。

**Blocked by:** 03 — 浏览 Java 后端学习路径与阶段、05 — 关联并浏览学习资源

**Status:** done

- [x] 首页的职业方向入口和推荐学习资源来自权威内容，不包含占位卡片或空分类。
- [x] 导航和首页只展示已经写入真实内容的学习路径类型与入口。
- [x] 用户可以只通过站内链接从首页进入 Java 后端路线、阶段、知识点和学习资源。
- [x] 生产构建、构建后链接检查和浏览器烟雾测试覆盖完整核心学习旅程及 GitHub Pages 子路径。

## Comments

- 2026-12-30：已在提交 `c223eeeb` 完成实现。共享查询层新增 `hasPublishedContent` 与 `getPublishedPaths`，由通过共享内容完整性校验的 Content Collections 派生已发布学习路径、路径类型和首页卡片；路径只要拥有阶段、知识模块、路径位置或直接关联学习资源即视为有真实内容，空分类不进入导航、首页或静态路由。`getRecommendedResources` 从已发布内容直接关联的真实学习资源中按路径级优先、标题顺序精选 4 条，替换原先静态的「项目原则」卡片，首页卡片全部带有可用链接，不包含占位卡片。核心烟雾测试从首页经 `/computer-science-roadmap/careers/java-backend/`、`/computer-science-roadmap/careers/java-backend/stages/foundations/`、`/computer-science-roadmap/knowledge/java-basics/` 全部站内子路径链接到达知识点，再打开直接关联的 `The Java Tutorials` 外部资源。`npm run verify` 通过（15 个内容完整性测试、Astro 类型检查 0 错误、26 页生产构建、42 条站内子路径链接检查、18 个 Playwright 浏览器测试），响应式布局、主题刷新保持与键盘无障碍测试保持通过。两轴代码审查以 `f51aee6` 为固定点并行完成，修复了已发布路径判定遗漏仅关联资源路径、重复查询、核心旅程未真正打开资源以及超出规格的首页主行动按钮；共享内容完整性校验已覆盖实体 ID、悬空引用、关系约束与资源目标，发现入口无需新增校验规则。
- 2026-12-30：GitHub Actions 运行 [52767273249](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/52767273249) 的验证全部通过；首次推送运行 52766786169 的部署阶段遇到 GitHub Pages artifact 元数据瞬时 API 延迟，已通过重新推送触发完整验证与 Pages 部署。
