# 19: 报告并显式清理无引用附件

**What to build:** 提供无引用附件检查与清理能力，默认只报告可删除附件，只有管理员执行独立显式命令时才删除文件。

**Blocked by:** 13 — 导入 Markdown 附件并控制公开范围

**Status:** done

- [x] 检查覆盖学习内容和附件元数据中的有效引用，并准确报告无引用附件。
- [x] 默认检查和预览命令不修改或删除任何文件。
- [x] 只有独立显式删除命令才删除无引用附件，被引用附件和其他内容保持不变。
- [x] 临时工作区测试覆盖全部引用、部分引用、无引用、报告模式和显式删除。

## Comments

- 2027-01-02 实现 `48c285f`，补测清理 `aa8640c`。新增共享导入核心 `scripts/import-document/core/cleanup.ts` 与 CLI 子命令：`unreferenced-report [--workspace <目录>]` 只读生成带 `integrity` 的无引用附件报告，列出附件 ID、原始文件名、元数据路径、公开文件路径及元数据/文件摘要；`unreferenced-delete <报告.json|-> --confirm <integrity> [--workspace <目录>]` 是独立显式删除命令。引用检查覆盖知识点 `attachmentIds`、正文 Markdown 链接与图片（含相对规范知识点 URL 的路径和同源绝对 URL），并核对附件元数据、对应公开文件及文件摘要；`public/attachments/originals/`、`originals/`、未知文件、无效或重复元数据不进入删除集合。
- 删除命令校验报告 `integrity`、确认标识与工作区 ID；在既有 `.import-document.lock` 工作区锁内重新生成并比对最新报告，报告后新增引用或文件/元数据变化都会拒绝并要求重新生成。复用事务写入器 `scripts/import-document/core/transaction.ts` 的暂存、备份与回滚能力，经新增 `deleteTransaction` 原子删除元数据与对应文件，保留无关文件和原始文件。README 与 CLI 帮助同步说明命令、退出码和安全边界。
- 测试新增 `tests/import-cleanup.test.ts` 8 项，全部使用隔离临时工作区与合成内容：覆盖全部引用、部分引用、全部无引用、报告只读且导入预览不改动现有附件、显式确认删除、篡改/错误确认/跨工作区报告拒绝、报告后新增引用保护、文件或元数据变化拒绝、工作区锁占用、第二阶段删除失败完整回滚以及 CLI 报告/删除与重复参数拒绝。
- 以工单 18 最终提交 `6cef027` 为固定点并行执行 Standards 与 Spec 两路复审。已处理发现：事务写/删分支抽取 `stashExisting` 并改用可辨识操作联合类型；报告对象冻结并保持 `readonly` 契约；引用提取改为按名返回并优先用知识点 Schema 解析、无效知识点保留保守回退；CLI 新命令遵循既有延迟加载并复用重复选项拒绝；正文相对与同源绝对附件链接纳入有效引用。未留未处理发现。
- 验证：`npm run verify` 通过 19 项内容测试、83 项导入测试、Astro 检查 0 错误/0 警告/0 提示、27 页构建、50 条搜索索引、45 条站内链接检查和 36 项 Playwright 浏览器测试。本地 CLI 烟雾（隔离临时工作区、合成内容）：`unreferenced-report` 退出码 0 仅报告无引用的 `attachment:file-orphan`，未改动文件；`unreferenced-delete` 缺少确认退出码 2；带正确 `integrity` 删除该元数据与公开文件，保留被 `attachmentIds` 引用的 `attachment:file-kept` 与无关文件，随后报告为空。
- GitHub Actions 运行 [53265220040](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/53265220040)（实现提交 `48c285f`）的 Verify site（1m36s）与 Deploy to GitHub Pages（23s）均成功。发布站点烟雾：`/computer-science-roadmap/` 首页标题“计算机学习路径与资源导航”、资源库、搜索、Java 后端职业方向与 MySQL 索引知识点均返回 200，首页引用的哈希样式资源 `MainLayout.Cuv5wMWd.css` 返回 200。
