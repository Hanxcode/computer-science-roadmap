# 选定静态中文搜索方案：Pagefind 构建期实体记录

状态：已接受

Ticket 07 在真实中文已发布内容（50 条实体、五类可搜索实体、17 条代表性中文查询）和 `/computer-science-roadmap/` 子路径下比较了四种静态搜索候选：Pagefind 原样 HTML 索引、Pagefind 构建期实体记录、MiniSearch + `Intl.Segmenter`、Fuse.js。证据与逐查询结果记录于 `docs/search-proof/README.md` 和 `docs/search-proof/prototype/evidence/results.json`，由 `npm run proof:search` 重复验证。

我们选定 **Pagefind**：在构建期从 Astro Content Collections 读取已发布内容，通过 Pagefind Node API 为每条实体生成带标题权重、`type`/`difficulty`/`path_kind` 过滤元数据与规范 URL 的虚拟 HTML 记录；浏览器端使用 Pagefind core API 查询，不依赖在线服务，也不把搜索库引入生产构建入口。它同时满足中文分词、字段加权、匹配摘要、结构化筛选元数据与分块索引，当前语料浏览器必需文件约 211 KB（gzip 约 148 KB）。

字段权重不能单独保证所有中文标题命中都排在正文偶发命中之前，尤其是查询包含标点或连接词时。因此搜索结果统一经过确定性的标题优先重排：规范化后完整标题相等优先，其次是标题包含查询，再次是标题覆盖查询词项，其余保持引擎原顺序。该规则与具体引擎无关，原型对三个可比较候选使用同一规则，Ticket 08 的生产搜索沿用该行为。MiniSearch 作为体积更小但需自行维护分词、摘要与筛选逻辑的备选；Fuse.js 缺少中文词边界与索引结构；直接索引生产 HTML 无法覆盖独立知识模块和资源条目，且摘要噪声明显。

## 影响

Ticket 08 实现全站搜索时沿用已验证的构建期实体记录、浏览器查询接缝与标题优先重排，并遵守子路径约束：显式校验 `/computer-science-roadmap/` 前缀、按 URL 去重所需的学习资源稳定锚点、知识模块既有 `#module-<slug>` 锚点以及权重与过滤元数据。内容访问继续遵循 ADR-0002，原型的一次性依赖与页面不进入生产站点或 `dist/`。
