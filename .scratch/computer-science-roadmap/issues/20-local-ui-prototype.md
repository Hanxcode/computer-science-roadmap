# 20: 原型验证并选择本地界面形态

**What to build:** 基于稳定后的计划与应用契约制作可运行原型，比较轻量 Web UI 与桌面封装在文件选择、预览、诊断、附件审批、冲突处理和确认流程上的体验，并记录本地界面形态决定。

**Blocked by:** 13 — 导入 Markdown 附件并控制公开范围、14 — 批量导入、跳过阻断项并原子应用、16 — 端到端导入普通文本型 PDF、18 — 端到端导入 DOCX

**Status:** done

- [x] 原型使用真实导入核心和四类格式夹具展示文件选择、预览、诊断、附件、冲突和批次状态。
- [x] 比较方案在启动方式、分发、维护成本、键盘可用性和审阅体验上的表现。
- [x] 选定轻量 Web UI 或桌面封装，记录理由、验证结果和需要在正式界面保留的关键交互。
- [x] 原型保持一次性定位，不成为独立解析或写入实现。

## Comments

- 2027-01-02 实现 `1808b29`。新增一次性隔离原型 `docs/local-ui-proof/`：`prototype/web-server.mjs` 只暂存上传文件、调用共享核心 `previewImportBatch`/`applyImportBatch`/`previewImport`/`applyImport` 并返回结果；`public/` 为键盘可操作的无障碍审阅页；`desktop/main.cjs` Electron 封装复用同一服务与页面；`lib/server-process.cjs` 共用服务启动握手。固定合成样例共 7 个文件（`fixtures/manifest.json` 记录字节与 SHA-256，PDF/DOCX 复用已验证样例并按字节复制），覆盖 Markdown 与相对附件 `diagram.png`、TXT、文本 PDF、DOCX、目标冲突 Markdown 与含修订/公式/脚注的阻断 DOCX。原型不新增解析或写入实现，确认写入只在隔离临时工作区。
- 可复现实测（`npm run proof:local-ui`，结果 `docs/local-ui-proof/prototype/evidence/results.json`）：Web UI 与 Electron 封装均通过 4 个流程——批次预览、阻断项跳过与原子批次确认；Markdown 附件逐项批准后重新预览与单文件确认；目标冲突换新 ID 后重新预览与应用；目标冲突显式覆盖后重新预览与应用。真实文件夹选择上传 7 个文件（6 来源 + 1 伴随附件），相对附件默认仅本机，未批准附件与 `originals/` 不写入公开目录，预览不写工作区，应用后工作区均通过 `validateContent`。上传后全部审阅与确认操作仅用键盘完成，焦点轮廓可见，重新预览后焦点保留在按钮、应用后移至 `role=status` 结果区。各 5 次冷启动中位数：轻量 Web UI 808 ms（本机服务 403 ms + 全新 Playwright Chromium 页面 405 ms），Electron 706 ms；Web 新增运行时依赖 0、原型源码 40,296 B；Electron 45.8.3 运行时 13 包、二进制约 376 MB。选定轻量 Web UI，记录 [ADR-0009](../../../docs/adr/0009-local-ui-shape.md) 与[验证报告](../../../docs/local-ui-proof/README.md)，并明确实测与尚待验证范围（桌面安装包/签名、屏幕阅读器人工播报、Firefox/Safari 目录选择、真实大文件、工单 21 限制与失败恢复界面等）。
- 共享核心契约观察：`previewImportBatch` 目前只接收 `workspace`，不能逐项传 `publishAttachments`、`id`、`slug`、`overwrite` 或 `original`。原型用单文件 `previewImport` + `applyImport` 完成逐项附件审批与冲突换 ID/覆盖，并在单文件重新预览后禁用旧批次应用；工单 22 需扩展共享核心批次契约（如逐项 `PreviewOptions` 或从独立计划刷新批次）并补核心测试，不得在界面层复制解析、冲突或事务写入逻辑。
- 以工单 19 完成点 `b1ec705` 为固定点并行执行 Standards 与 Spec 两路复审。已处理发现：同步报告/ADR 实测中位数与 `results.json`；在原型 `package.json`/锁文件声明 `@playwright/test@1.66.1` 并记录根项目依赖与 Playwright Chromium 前置；抽取 Web/桌面共用的服务启动握手助手与键盘证据序列化；移除未读字段与未用 `--host`；补充显式覆盖流程使覆盖控件被实测覆盖；修正焦点轮廓计算样式表述（Web `solid 3px`、Electron `solid 2.4px`）及键盘覆盖范围说明。未留未处理发现。
- 验证：`npm run proof:local-ui` 通过（隔离 `npm ci`、两候选各 4 流程与 5 次启动、证据更新）；`npm run verify` 通过 19 项内容测试、83 项导入测试、Astro 检查 0 错误/0 警告/0 提示、27 页构建、50 条搜索索引、45 条站内链接和 36 项 Playwright 浏览器测试。实现提交 `1808b29` 的 GitHub Actions 运行 [53267572973](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/53267572973) 的 Verify site（1m35s）与 Deploy to GitHub Pages（23s）均成功。发布站点烟雾 `/computer-science-roadmap/`：首页、资源库、搜索、Java 后端职业方向与 MySQL 索引知识点均返回 200 且标题/H1 正确，样式资源 `_astro/MainLayout.DlvzTOA6.css` 返回 200。本地原型服务烟雾（默认隔离临时工作区）：`/` 返回含文件选择与标题的页面，`/api/health` 返回 `ok:true` 与共享核心标记。
