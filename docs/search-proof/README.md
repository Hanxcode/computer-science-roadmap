# 07 静态中文搜索验证：结论与证据

**验证问题：** 在真实中文已发布内容和 GitHub Pages `/computer-science-roadmap/` 子路径下，哪一种静态搜索方案能同时满足构建期生成索引、浏览器内查询、五类可搜索实体、中文匹配、标题优先排序、结果摘要、合理索引体积与静态部署约束？

**结论：选定 Pagefind（构建期通过 Node API 按实体生成虚拟 HTML 记录并按字段加权，浏览器端调用 Pagefind core API 查询，结果再经过共享的标题优先重排）。** MiniSearch + `Intl.Segmenter` 作为备选；Fuse.js 与未标注的 Pagefind 原样 HTML 索引不满足验收要求。决定同时记录在 [ADR-0006](../adr/0006-static-chinese-search-approach.md)。

本目录是 Ticket 07 的一次性验证原型与证据：原型依赖只在 `prototype/package.json` 中声明（含指向根目录的本地依赖，仅用于复用 Content Collections），不进入生产站点依赖、`src/` 或 `dist/`；原型页面只在本地 `.cache/site/__search-proof/` 副本中提供。

## 语料与查询

原型通过一次性 Astro 构建端点（`prototype/astro.corpus.config.mjs` + `prototype/corpus-endpoint.astro`）调用共享 `loadValidatedContent()` 与 `getCollection('points')`，遵循 ADR-0002「以 Content Collections 作为权威内容入口」，不直接解析内容文件，构建产物只写入 `.cache/`。语料覆盖 `GLOSSARY.md` 中 **50** 条真实中文已发布内容（学习路径 1、学习阶段 3、知识模块 6、知识点 18、学习资源 22）；内部 ID 与外部 URL 不参与全文匹配，符合规格的搜索字段决定。

17 条代表性中文查询：`MySQL 索引`、`Java 并发`、`并发`、`缓存`、`事务隔离级别`、`廖雪峰`、`面向对象`、`持续交付`、`异常处理`、`联合索引`、`接口设计`、`构建、测试与持续交付`、`Docker 与持续交付`、`Spring Boot`、`Java 后端开发`、`职业方向`、`技术专题`。

## 候选方案与实测对比

| 维度 | A. Pagefind 原样 HTML | B. Pagefind 实体记录（选定） | C. MiniSearch + `Intl.Segmenter` | D. Fuse.js |
| --- | --- | --- | --- | --- |
| 构建时索引生成 | CLI/Node 直接索引 `dist/` 的 26 个页面，零标注 | Node API `addHTMLFile` 按 50 条实体生成虚拟 HTML，标题权重 10、简介 4、标签/资源类型 3、正文 1，并带 `type`/`difficulty`/`path_kind` 过滤元数据 | Node 端 `Intl.Segmenter('zh-CN')` 分词后序列化倒排索引 `index.json` | Node 端导出 50 条文档清单 `documents.json` |
| 浏览器查询 | 加载 wasm 索引与 worker，core API | 同左，core API + filters | 纯 JS 加载 `index.json`，自行维护排序与过滤 | 纯 JS 全量扫描文档做模糊匹配 |
| 中文匹配 | 中文分词可用，但导入页正文形成噪声；`廖雪峰` 首位是阶段页而非资源 | 中文专有名词与中英混排均命中：`廖雪峰` → `resource:liaoxuefeng-java`，`联合索引` → 知识点与资源摘要 | 分词可控，中文/中英混排均命中 | 子串模糊匹配，缺少中文词边界；`Java 后端开发` 时低分噪声条目仍入选 |
| 标题优先与摘要 | 无字段权重；摘要混杂导航与资源汇总，标题优先仅偶然成立 | 字段加权给出基础相关性，所有候选返回后再按完整标题、标题包含和标题词项覆盖统一重排。`接口设计`、两个带连接词的完整标题查询均由标题命中条目居首；`并发` 查询中仅在正文提到并发的 `point:collections-generics` 排在标题命中之后；返回 Pagefind 自带匹配摘要 | 字段加权后可复用同一重排规则，需自写摘要截取 | 权重可配且可复用同一重排规则，需自写摘要 |
| 五类实体覆盖 | 缺独立知识模块结果，资源汇总到 `/resources/` 单页 | 五类全部覆盖，知识模块进入 `#module-*` 稳定锚点，资源进入 `#resource-*` 锚点 | 五类全部覆盖（独立文档 + 字段） | 五类全部覆盖（独立文档 + 字段） |
| 索引体积（当前语料） | 总 674,056 B；浏览器必需 238,729 B（gzip 175,095 B） | 总 646,117 B；浏览器必需 210,790 B（gzip 147,764 B） | 168,064 B（gzip 42,828 B） | 86,676 B（gzip 25,392 B） |
| 静态部署约束 | 需 wasm/worker；bundle 放在 `__search-proof/` 时必须显式 `baseUrl` | 同左；按 URL 去重，要求每个资源有独立锚点；可分块索引随内容增长 | 单文件 JSON 随语料线性增长；无 wasm；无内置 filters | 全量文档常驻浏览器；无中文分词与结构化筛选 |

体积口径：`浏览器必需` 排除 Pagefind 自带的 UI 组件包（`pagefind-ui*`、`pagefind-component-ui*`、`pagefind-modular-ui*`、`pagefind-highlight.js`），只计 core JS、worker、wasm、meta、index 与 fragment；gzip 为逐文件压缩之和，反映静态托管传输量级。

## 关键证据

完整逐查询、逐候选结果保存在 [`evidence/results.json`](evidence/results.json)，由 `npm run proof:search` 自动生成。核心可重复断言：

- **五类实体与子路径链接：** B/C/D 均覆盖五类实体；共验证 **53** 个去重结果链接（含模块与资源的稳定锚点）全部以 `/computer-science-roadmap/` 开头、HTTP 200 且锚点 `id` 存在。
- **标题优先：** 共享重排规则先比较规范化标题是否与查询相等，再判断标题是否包含查询或覆盖全部中文词项，最后保持引擎原顺序。`MySQL 索引`、`Java 后端开发`、`接口设计`、`构建、测试与持续交付` 与 `Docker 与持续交付` 均由对应标题命中条目居首；`并发` 查询中标题为「集合与泛型」、仅在正文提到并发的 `point:collections-generics` 明确出现在结果中，并排在标题命中的 `point:java-concurrency` 之后（B/C/D 均通过）。
- **中文匹配与摘要：** `廖雪峰` 命中 `resource:liaoxuefeng-java`，`联合索引` 命中 `point:mysql-indexes` 与 `resource:mysql-indexes` 并返回包含关键词的摘要；例如 `MySQL 索引` 在 B 中的摘要为「MySQL 索引与查询优化. 理解 B+ 树索引、联合索引最左前缀与执行计划，定位并优化慢查询。」
- **过滤元数据：** B 的 `Pagefind.filters()` 实测返回 `type`（学习路径 1、学习阶段 3、知识模块 6、知识点 18、学习资源 22）、`difficulty`（入门 7、进阶 10、高级 1）与派生 `path_kind`。当前真实内容只有「职业方向」路径，因此只对该已存在分类断言筛选命中，并用 `type=知识点`、`difficulty=入门`、`path_kind=职业方向` 与 `Java` 验证组合过滤；没有虚构「技术专题」或「计算机基础」内容。

## 选定理由与取舍

选择 **B（Pagefind 实体记录）**：它是唯一在静态站点语境下同时提供成熟中文分词、字段加权、匹配摘要、结构化 filters 与分块索引的方案，浏览器查询无需在线 API；当前语料 gzip 传输约 148 KB，分块结构比单文件 JSON 更适合后续内容扩充。Pagefind 的单靠字段权重不能保证含连接词的完整中文查询都按标题优先，验证加入一层确定性的客户端重排规则。A 证明「零标注直接索引 HTML」不能覆盖五类实体且噪声明显；C 体积最小、控制力最强，但要自行维护分词、摘要与筛选逻辑，作为 wasm/部署受限时的备选；D 缺少中文词边界与索引结构，不适合作为首版。

Ticket 08 接入时需要承担的具体约束（原型已逐项验证）：

1. 构建期由 Content Collections 生成实体记录并调用 Pagefind Node API `addHTMLFile`，按 `data-pagefind-weight` 给标题/简介加权，按 `data-pagefind-filter` 输出 `type`、`difficulty` 与派生的路径类型；浏览器返回结果后复用标题优先重排；生产产物只依赖静态 bundle 中的 Pagefind core。
2. 原型 bundle 位于 `/computer-science-roadmap/__search-proof/` 时必须 `Pagefind.options({ baseUrl: '/computer-science-roadmap/' })`；若生产 bundle 放在 `/computer-science-roadmap/pagefind/`，Pagefind 可由脚本路径自动推断，但仍应显式校验子路径链接。
3. Pagefind 按结果 URL 去重，资源库必须给每个学习资源增加稳定锚点（如 `#resource-liaoxuefeng-java`）；知识模块锚点 `#module-<slug>` 已在生产页面存在。
4. 结果链接必须全部保留 `/computer-science-roadmap/`；`npm run test:links` 与浏览器测试继续覆盖结果链接与锚点。

## 复现

```sh
npm run proof:search
```

该命令会先安装原型隔离目录中的依赖，再通过 Astro Content Collections 导出语料、生成四个候选索引，在 `http://127.0.0.1:<port>/computer-science-roadmap/` 上用 Playwright 驱动真实浏览器查询、验证链接与过滤元数据并覆盖 `evidence/results.json`。`prototype/harness.html` 也可作为一次性交互页面手动点击查询并查看状态；运行产生的 `.cache/` 与 `node_modules/` 不纳入版本控制。
