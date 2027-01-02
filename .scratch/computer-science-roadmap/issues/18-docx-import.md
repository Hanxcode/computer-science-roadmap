# 18: 端到端导入 DOCX

**What to build:** 将选定 DOCX 解析方案接入共用导入计划与应用流程，使 DOCX 能生成知识点 Markdown 正文和附件，并对复杂排版与降级结构给出明确诊断。

**Blocked by:** 12 — 确认并应用单个导入计划、13 — 导入 Markdown 附件并控制公开范围、17 — 验证 DOCX 解析并确定支持契约

**Status:** done

- [x] DOCX 可以按已确认契约转换标题层级、段落、列表、表格、图片、超链接和基本文字格式。
- [x] 提取附件默认非公开，只有导入计划中明确批准的附件进入公开附件目录。
- [x] 浮动图片、文本框和其他复杂排版产生可定位的降级或不支持诊断。
- [x] 确认并应用后的 Markdown 与附件通过网站内容完整性校验、生产构建和子路径渲染。
- [x] 固定中文 DOCX 样例的端到端测试覆盖完整保留、降级、不支持、公开审批和应用结果。

## Comments

- 2027-01-02 实现 `2430ce9`。共享导入核心接入根项目锁定的 `fflate@0.8.4` 与 `@xmldom/xmldom@0.9.12`，新增有界 OOXML 适配层 `scripts/import-document/readers/docx.ts`，按 [ADR-0008](../../../docs/adr/0008-docx-parsing-contract.md) 转换标题层级、段落、嵌套无序/有序列表、简单 GFM 表格、外部超链接、粗体/斜体/下划线/删除线、内嵌与浮动图片及图注；`preview`、`apply`、`batch-*`、逐项附件审批、DOCX 原件 `repository`/`public` 留存与事务回滚复用既有流程。DOCX 诊断新增段落序号与表格序号定位字段。
- 五份固定合成中文样例覆盖完成保留（基础样例私有图片警告 → 批准后 `ready`/`preserved`，360×110、598 B PNG 字节与 SHA-256 一致）、带警告降级（`degraded-layout.docx` 的 `FLOATING_IMAGE` 第 3 段、`TEXT_BOX` 第 6 段，Choice/Fallback 文本仅输出 1 次；`degraded-complex-table.docx` 的 `COMPLEX_TABLE` 表 1 按行列表）、明确不支持（`unsupported-content.docx` 的第 3 段两条 `UNSUPPORTED_REVISION`、第 4 段 `UNSUPPORTED_EQUATION`、第 5 段 `UNSUPPORTED_FOOTNOTE`，预览保留插入文字且不输出公式、脚注和删除文字，整份阻断）与损坏阻断（`CORRUPT_DOCX` 空正文）。补测 ADR 留给工单 18 的守卫：OLE `UNSUPPORTED_OBJECT`、批注 `UNSUPPORTED_COMMENT`、非图片图形和 VML 图片 `UNSUPPORTED_GRAPHIC`（阻断且定位到段落）、缺失图片关系/媒体与超链接关系 `IMAGE_MISSING`/`LINK_UNCERTAIN`（降级警告且定位到段落，可确认应用）。
- 以工单 17 最终提交 `1849b2d` 为固定点并行执行 Standards 与 Spec 两路复审。已处理发现：抽取共享 `PendingExtracted`、`lineForPlaceholder`、`failedConversion` 到 `core/plan.ts`；抽取 `AlternateContent` 分支与公式诊断辅助；删除未使用字段；捕获段落标记修订、表格行修订和块级修订包装；文本框内表格内容保留并报告 `TEXT_BOX`；排除文本框内图片的重复提取与错误 `FLOATING_IMAGE` 标记；标题保留转义、格式与安全链接目标；复杂表格降级行保留图片引用与行号，避免公开未引用附件。补充对应合成 DOCX 守卫测试与站点渲染断言。
- 验证：根目录临时移开 `docs/docx-proof/prototype/node_modules` 后执行 `npm ci --no-audit --no-fund` 安装 367 个包，DOCX 14 项测试与 CLI 烟雾通过，确认不依赖原型目录。`npm run verify` 通过 19 项内容测试、75 项导入测试、Astro 检查 0 错误/0 警告/0 提示、27 页构建、50 条搜索索引、45 条站内链接检查和 36 项 Playwright 浏览器测试。本地 CLI 烟雾（隔离临时工作区）：基础样例默认退出码 1（`warning`/`degraded`，598 B 私有图片 `attachment:file-3affe95a9028e7bc584f333b`），逐项批准并 `--original repository` 后退出码 0（`ready`/`preserved`，4 项基线），删除源 DOCX 后确认应用写入 4 个文件（知识点、原件、附件、附件元数据）且内容校验通过；布局样例退出码 1 定位到第 3 段与第 6 段；不支持样例退出码 2 定位到第 3、3、4、5 段。
- GitHub Actions 运行 [53263393969](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/53263393969) 的 Verify site（1m13s）与 Deploy to GitHub Pages（35s）均成功。发布站点在 360px 视口下首页、资源库、搜索与 MySQL 索引知识点均返回 200、标题正确且无横向溢出；发布首页引用的哈希资源 `MainLayout.C6TpL5eR.css` 返回 200，与本地生产构建一致。隔离生产构建下的站点测试在 `/computer-science-roadmap/` 子路径渲染 DOCX 导入正文：标题层级、粗体/斜体/下划线/删除线、嵌套与有序列表、3×3 表格、两个外部链接、获批内嵌图片（`naturalWidth=360`）与私有图片降级替代文字、文本框块引用仅出现 1 次，未公开原件返回 404。
