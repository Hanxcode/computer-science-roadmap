# 21: 测量并执行导入限制

**What to build:** 根据真实解析、内存占用和 GitHub 仓库约束测量并确定文件大小、单次批量数量和附件总量限制，在导入计划与 CLI 中阻止超限操作。

**Blocked by:** 13 — 导入 Markdown 附件并控制公开范围、14 — 批量导入、跳过阻断项并原子应用、16 — 端到端导入普通文本型 PDF、18 — 端到端导入 DOCX

**Status:** done

- [x] 使用真实 Markdown、TXT、PDF 和 DOCX 样例记录解析稳定性、内存占用与仓库体积测量结果。
- [x] 确定并记录单个文件大小、单次批量数量和附件总量限制及依据。
- [x] 导入计划在写入前识别超限情况并给出可定位诊断，CLI 返回明确失败状态。
- [x] 边界值测试覆盖刚好允许和超过限制的文件、批量与附件总量。

## Comments

- 2027-01-02 实现 `b3bc5b8`，复审修订 `d1f849a`。新增轻量共享配置与错误契约 `scripts/import-document/limits.ts`，核心辅助集中在 `scripts/import-document/core/limits.ts`；限制值为单个原始文件与单个附件 1 MiB、单次批量 10 个文件、`public/attachments/`（含公开留存原件）与 `originals/` 附件及留存原件总量 64 MiB（元数据 JSON 不计入）、DOCX 解压后全部 ZIP 条目（含 XML 与嵌入媒体）总量 4 MiB。源文件在读取和解析前 `stat` 检查，附件在读取/提取后校验大小，DOCX 先以不解压的中央目录遍历累计全部条目大小；`previewImportBatch` 在任何文件预览前检查数量并改为顺序预览，`previewImport` 与 `applyImportBatch`/`applyImport` 共用批次数量守卫。超限计划返回定位到源文件、行号（适用时）、`limitBytes` 与 `actualBytes` 的 `SOURCE_TOO_LARGE`、`ATTACHMENT_TOO_LARGE`、`DOCX_EXPANDED_TOO_LARGE` 或 `ATTACHMENT_TOTAL_TOO_LARGE` 诊断；批次数量超限与锁内复核总量超限抛出共享 `ImportLimitError`（CLI 退出码 2，应用失败信息列出涉及文件）。计划与批次保持 `version: 1` 结构，旧计划正常应用，超限旧计划在应用前被单个附件/原件大小复核拒绝。
- 可复现实测（`npm run proof:import-limits`，执行 `node scripts/measure-import-limits.ts`，结果 `docs/import-limits-proof/results.json`，方法与 GitHub 官方约束来源见 `docs/import-limits-proof/README.md` 和 `docs/adr/0010-import-file-batch-and-attachment-limits.md`）：大样例只在系统临时目录生成并在结束后删除，仓库未保存生成的大文件；环境 Node.js v24.15.0、Windows 10.0.26300 x64、Intel Core i7-14650HX、16,547,704 KiB 内存，单项 3 次取中位数。1 MiB Markdown + 256 KiB 已批准附件：17,273 ms（草稿预览 3,429 / 批准后重预览 8,599 / 应用 5,283）、峰值 RSS 1,060,256 KiB、工作区 1,311,194 B、附件 262,144 B；1 MiB TXT：32 ms / 123,796 KiB / 工作区 1,048,976 B；约 1 MiB 文本型 PDF + 347 KiB 嵌入附件：3,107 ms / 508,132 KiB / 工作区 829,286 B / 附件 347,358 B；约 1.01 MiB DOCX（含 1,011,650 B PNG）：76 ms / 145,396 KiB / 工作区 1,012,574 B / 附件 1,011,650 B；接近 4 MiB 解压条目的 DOCX：815 ms / 511,832 KiB / 工作区 3,275,311 B。10 文件混合批次（Markdown/TXT/PDF/DOCX）：7,726 ms / 1,033,428 KiB；四种格式分别超过单文件上限 1 字节均在 9–11 ms 内以 `SOURCE_TOO_LARGE` 阻断（峰值 RSS 114,956–115,408 KiB）；DOCX 超解压预算 11 ms / 115,404 KiB 阻断；11 文件批次在 <1 ms、114,152 KiB 拒绝 `BATCH_TOO_LARGE`；仅阅读器解析 2 MiB Markdown 压力项 5,513 ms / 914,132 KiB。另通过共享核心解析并应用仓库固定中文 PDF/DOCX 样例 6 份（基础、多栏、布局链接、浮动图片与文本框、复杂表格），2 份 ready、4 份按预期降级 warning，耗时 33–175 ms、峰值 RSS 116,476–148,064 KiB、工作区 475–9,462 B、附件 0–7,758 B。
- 总量执行：`previewImport` 扫描工作区当前 `public/attachments/` 与 `originals/`，只计入计划中已批准附件和留存原件的实际写入，已有同摘要附件计 0；`commitPlans` 在 `.import-document.lock` 内重新扫描并按实际确认写入计算最终总量，覆盖共享附件去重、跳过条目、已有同内容附件、覆盖差量与留存原件，超限在事务写入前抛出 `ImportLimitError`，不留下部分写入。当前 `previewImportBatch` 只接受 `--workspace` 且批次附件保持非公开，因此组合超限在确认阶段按实际确认项确定，错误信息列出涉及源文件；共享辅助与错误已导出供工单 22 的逐项审批批次复用。
- 以工单 20 完成点 `cab55ac` 为固定点并行执行 Standards 与 Spec 两路复审。已处理发现：DOCX 解压预算改为不解压中央目录遍历全部 ZIP 条目（含媒体）并报告完整精确 `actualBytes`，同步 ADR/README/CLI 口径并补刚好 4 MiB 与超过 1 字节边界；集中限制消息与批次数量守卫、移除 `core/limits.ts` 重导出与多余过滤、复用附件写入列表，避免缺失附件载荷被误报为工作区不可读；应用时总量错误附加涉及文件；测量脚本加入固定中文 PDF/DOCX 样例并四舍五入中位数；补旧版超限附件/留存原件计划应用拒绝测试。保留 DOCX 解压上限作为实测推导的单文件安全边界并在 ADR 说明；批次组合预览限制在 ADR 说明由确认阶段锁内复核承担。未留未处理发现。
- 测试新增 `tests/import-limits.test.ts` 18 项：恰好上限与超限的源文件、单个附件、DOCX 解压条目、批次数量、附件总量；解析前拒绝；共享附件去重、跳过、已有附件、留存原件计入；应用前锁内复核；失败无部分写入；超限批次条目可跳过其余仍应用；旧计划结构兼容及超限旧计划拒绝；CLI 退出码、帮助与诊断定位。验证：`npm run verify` 通过 19 项内容测试、101 项导入测试、Astro 检查 0 错误/0 警告/1 既有提示（`docs/local-ui-proof/prototype/verify.mjs` 未使用 `require`）、27 页生产构建、Pagefind 50 条已发布实体、站内链接检查和 36 项 Playwright 浏览器测试。本地隔离临时工作区 CLI 烟雾：`exact-source` 退出 0 ready；`over-source` 退出 2 blocked `SOURCE_TOO_LARGE` actualBytes 1,048,577；11 文件 `batch-preview` 退出 2 且 stdout 为空、stderr 含 10/11 数量；总量刚好上限退出 0 ready，超过 1 字节退出 2 blocked `ATTACHMENT_TOTAL_TOO_LARGE` actualBytes 67,108,865；以阻断计划确认应用退出 2 且无写入。
- 实现与复审修订（`b3bc5b8`、`d1f849a`）在提交 `d1f849a` 的 GitHub Actions 运行 [53270977370](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/53270977370) 的 Verify site（1m53s）与 Deploy to GitHub Pages（26s）均成功。发布站点烟雾 `/computer-science-roadmap/`：首页标题“计算机学习路径与资源导航”、资源库“学习资源”、搜索“搜索全站内容”、Java 后端职业方向与 MySQL 索引知识点均返回 200 且标题/H1 正确，首页样式 `_astro/MainLayout.DlvzTOA6.css` 返回 200（21,015 字节）。无阻塞项。
