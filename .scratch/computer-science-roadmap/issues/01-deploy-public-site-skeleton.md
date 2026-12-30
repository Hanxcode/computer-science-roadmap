# 01: 部署公开站点骨架

**What to build:** 初始化 Astro 静态网站、严格 TypeScript、Tailwind、Git、GitHub Actions 和 GitHub Pages，在 `/computer-science-roadmap/` 子路径下发布包含首页与关于本站的可访问站点，并建立基础持续集成。

**Blocked by:** None (can start immediately)

**Status:** done

- [x] 项目可以完成开发启动和生产构建，Git 仓库与持续集成流程可用。
- [x] GitHub Actions 使用实际 GitHub 用户名和仓库配置，将首页与关于本站部署到 `/computer-science-roadmap/`。
- [x] 首页和关于本站具有文字站点名、语义化标题、基础响应式布局和可用的键盘导航。
- [x] 持续集成执行生产构建、构建后站内链接检查和首页到关于本站的浏览器烟雾测试。

## Comments

- 2026-12-30：已在提交 `29197d1` 完成实现。`npm run verify` 通过，GitHub Actions 运行 [52748363215](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/52748363215) 的验证与部署均成功。公开站点位于 https://hanxcode.github.io/computer-science-roadmap/ 。
