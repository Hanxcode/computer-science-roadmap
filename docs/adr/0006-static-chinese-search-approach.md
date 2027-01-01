# 选定静态中文搜索方案：Pagefind 构建期实体记录

状态：已接受

Ticket 07 在真实中文已发布内容（50 条实体、五类可搜索实体、13 条代表性中文查询）和 `/computer-science-roadmap/` 子路径下比较了四种静态搜索候选：Pagefind 原样 HTML 索引、Pagefind 构建期实体记录、MiniSearch + `Intl.Segmenter`、Fuse.js。证据与逐查询结果记录于 `docs/search-proof/README.md` 和 `docs/search-proof/prototype/evidence/results.json`，由 `npm run proof:search` 重复验证。

我们选定 **Pagefind**：在构建期从 Astro Content Collections 读取已发布内容，通过 Pagefind Node API 为每条实体生成带标题权重、`type`/`difficulty` 过滤元数据与规范 URL 的虚拟 HTML 记录；浏览器端使用 Pagefind core API 查询，不依赖在线服务，也不把搜索库引入生产运行时。它同时满足中文分词、标题优先排序、自带高亮摘要、结构化筛选元数据与分块索引，当前语料浏览器必需文件约 209 KB（gzip 约 146 KB）。MiniSearch 作为体积更小但需自行维护分词、摘要与筛选逻辑的备选；Fuse.js 缺少中文词边界与索引结构；直接索引生产 HTML 无法覆盖独立知识模块和资源条目，且摘要噪声明显。

## 影响

Ticket 08 实现全站搜索时沿用已验证的构建期实体记录与浏览器查询接缝，并遵守子路径约束：显式校验 `/computer-science-roadmap/` 前缀、按 URL 去重所需的学习资源稳定锚点、知识模块既有 `#module-<slug>` 锚点以及权重与过滤元数据。内容访问继续遵循 ADR-0002，原型的一次性依赖与页面不进入生产站点或 `dist/`。
