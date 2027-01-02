# 本地界面形态验证：轻量本地 Web UI 与桌面封装

**验证问题：** 在共享导入核心与 CLI 稳定后，哪一种本地界面形态能在管理员本机提供可运行的文件选择、预览、诊断、附件审批、冲突处理、阻断项跳过与批次确认流程，同时控制启动、分发和维护成本，并满足键盘可用性与审阅体验？

**结论：选定轻量本地 Web UI。** 正式界面（工单 22）由既有 Node.js 24 启动仅监听 `127.0.0.1` 临时端口的本地服务，复用共享导入核心，在浏览器中完成审阅与确认；不引入 Electron 桌面封装。理由、取舍与关键交互记录在 [ADR-0009](../adr/0009-local-ui-shape.md)。

本目录是工单 20 的一次性验证原型与证据。原型只负责输入暂存、调用共享核心和展示结果，不包含第二套解析或写入实现；原型验证脚本自身导入的 `@playwright/test@1.66.1` 与 `electron@45.8.3` 声明在隔离的 `prototype/package.json` 及其锁文件中，不进入生产站点、根项目锁文件或 `dist/`；共享导入核心及其解析依赖由仓库根目录既有 `npm ci` 提供（与 `npm run verify` 相同）。

## 复现

前置条件：仓库根目录已运行 `npm ci`，并已安装 Playwright Chromium（根项目 `npm run verify` 使用的 `npx playwright install chromium` 即满足）。在仓库根目录使用 Node.js 24 运行：

```sh
npm run proof:local-ui
```

命令在 `docs/local-ui-proof/prototype/` 按锁文件执行 `npm ci`（其 `postinstall` 安装固定版本 Electron 二进制），然后运行 `prototype/verify.mjs`，在隔离临时目录中依次驱动轻量 Web UI（Playwright Chromium）与桌面封装（Electron 45.8.3 通过 Playwright `_electron`）：
- 对每个候选执行批次确认、Markdown 附件逐项审批后重新预览、目标冲突换新 ID、目标冲突显式覆盖四个流程，全部通过真实文件选择、真实共享导入核心和隔离临时工作区验证。
- 每个候选重复 5 次冷启动测量并记录原始样本。
- 更新 [逐项证据](prototype/evidence/results.json)。确认写入只发生在验证脚本创建的隔离临时工作区，结束后删除；不修改仓库内容或合成样例。

运行 `npm run proof:local-ui:fixtures` 可重新生成合成样例；连续生成两次的字节与 SHA-256 一致。该证明不包含在 `npm run verify` 中，根项目测试、构建与部署不依赖 Electron。

## 固定合成样例与覆盖

样例位于 [`fixtures/selection/`](fixtures/selection/)，全部为合成值，[`manifest.json`](fixtures/manifest.json) 记录字节数与 SHA-256；其中 PDF 与 DOCX 复用已验证的固定合成样例并按字节复制。原型通过浏览器 `webkitdirectory` 真实文件夹选择上传这 7 个文件：6 个原始导入文件与 1 个伴随附件 `diagram.png`。

| 文件 | 角色 / 格式 | 预期共享核心结果 |
| --- | --- | --- |
| `blocked-docx.docx` | DOCX，含修订、公式、脚注 | 阻断：`UNSUPPORTED_REVISION` ×2、`UNSUPPORTED_EQUATION`、`UNSUPPORTED_FOOTNOTE` |
| `conflict-demo.md` | Markdown，与工作区预置 `point:conflict-demo` 冲突 | 阻断：`ID_DUPLICATE`、`SLUG_DUPLICATE`、`TARGET_CONFLICT`，冲突目标 `src/content/points/conflict-demo.md` |
| `docx-demo.docx` | 完整保留型 DOCX 合成样例 | 警告，唯一内嵌图片默认非公开（`ATTACHMENT_PRIVATE`） |
| `markdown-demo.md` + `diagram.png` | Markdown 与同目录相对图片附件 | 警告，相对图片被解析并默认非公开（`ATTACHMENT_PRIVATE`），正文保留说明文字且不写入公开路径 |
| `pdf-demo.pdf` | 完整保留型文本 PDF 合成样例 | 警告，位图与嵌入文本附件默认非公开（2 条 `ATTACHMENT_PRIVATE`） |
| `text-demo.txt` | 中文 TXT 合成样例 | 就绪，无诊断 |

批次整体状态为 `blocked`：4 个可确认，2 个阻断。工作区另预置一个合成知识点 `src/content/points/conflict-demo.md`，用于目标冲突；预置内容与应用后的工作区均通过共享 `validateContent` 校验。

## 实测流程与结果

两个候选使用同一页面、同一本地服务与同一共享核心，以下断言分别对 Web UI 与 Electron 桌面封装全部通过（详细逐项数据见 [results.json](prototype/evidence/results.json)）：

1. **真实文件选择与批次预览**：选择文件夹后上传 7 个文件（6 个原始来源、1 个伴随附件）。页面按名称列出 6 个独立计划，展示批次状态、逐文件状态/完整度/格式编码、目标路径、原始文件留存策略、诊断及位置、附件列表与转换预览。Markdown 相对图片 `diagram.png` 被识别为附件并显示“仅本机，未公开”；预览中只保留说明文字“合成示意图”，不出现未批准附件路径。预览前后隔离工作区文件列表保持为仅有预置冲突文件。
2. **阻断项跳过与批次确认**：`blocked-docx.docx` 与 `conflict-demo.md` 的“确认”单选项禁用，只能选择“跳过”。为其余 4 个文件明确选择“确认”、为 2 个阻断文件选择“跳过”后，“确认应用批次”才可操作；通过键盘触发后调用共享 `applyImportBatch` 原子写入 4 个知识点文件，结果列出全部写入路径。应用后工作区通过 `validateContent`；未批准附件与原始文件均未写入公开目录或 `originals/`；预置冲突文件内容保持不变。
3. **Markdown 附件逐项审批后重新预览**：勾选 `diagram.png` 后点击“重新预览此文件”，调用共享 `previewImport`（`publishAttachments`）重新生成不可变计划：状态由 `warning` 变为 `ready`，完整度 `preserved`，`ATTACHMENT_PRIVATE` 消失，`integrity` 变化，预览链接改写为 `/computer-science-roadmap/attachments/file-…png`，附件标记为“已批准公开”。批次预览因使用旧计划而禁用批次应用并提示共享核心接口限制；随后通过共享 `applyImport` 以新 `integrity` 确认，写入 3 个文件（知识点、公开附件字节与附件元数据），附件 SHA-256 与合成样例一致，工作区通过校验且未写入 `originals/`。
4. **目标冲突处理（新 ID 与显式覆盖）**：`conflict-demo.md` 默认阻断并列出冲突目标。展开单文件重新预览：
   - 输入新 ID `point:conflict-resolved` 与新规范地址 `conflict-resolved` 后重新预览，计划变为 `ready`、冲突清空、目标变为 `src/content/points/conflict-resolved.md`；调用共享 `applyImport` 写入 1 个文件，预置冲突文件内容保持不变，工作区通过校验。
   - 输入已有 ID `point:conflict-demo` 与地址 `conflict-demo` 并显式勾选“明确覆盖已有知识点”后重新预览，诊断清空且 `integrity` 变化；应用前预置文件保持不变，调用 `applyImport` 确认后仅覆盖该文件（仍只有 1 个文件），内容更新且工作区通过校验。
5. **键盘与焦点**：文件选择由 Playwright 设置真实文件夹上传完成；上传后的全部审阅与确认操作（确认/跳过单选项、附件审批复选框、展开逐项重新预览、输入冲突新 ID/地址、显式覆盖、触发重新预览与单文件/批次应用）都只用 `Tab`、`Space`、`Enter` 与文本输入完成。初始 Tab 顺序为“跳到导入审阅”跳转链接 → 文件选择框；每个键盘到达的控件都有实线可见焦点轮廓（计算样式 Web 为 `solid 3px`，Electron 为 `solid 2.4px`，断言至少 2px；证据记录每步 Tab 次数与 `outline`）。重新预览后焦点保留在“重新预览此文件”按钮，单文件应用后焦点移至该文件结果区域（`file-result-*`），批次应用后焦点移至批次结果区域（`apply-result`），两者均带 `role="status"` 与 `aria-live="polite"`。
6. **审阅体验**：两候选都展示转换预览、诊断代码/中文消息/定位、冲突目标、附件默认状态与审批结果；桌面封装没有额外审阅能力，仅替换窗口外壳。原型预览使用可滚动的 Markdown 源文本 `<pre>` 而非正式站点渲染器；正式界面应复用站点现有 Markdown 渲染与安全边界。

## 启动、分发与维护实测

本次证据环境：Node.js v24.15.0，Windows x64 10.0.26300，Intel Core i7-14650HX。启动时间各重复 5 次，取中位数（原始样本见 results.json）：

| 维度 | 轻量本地 Web UI | Electron 桌面封装 |
| --- | --- | --- |
| 运行方式 | Node.js 24 启动 `127.0.0.1` 临时端口本机服务，浏览器打开页面 | Electron 主进程启动同一本机服务子进程，`BrowserWindow` 载入同一页面 |
| 启动测量（冷启动至可交互） | 808 ms 总耗时；其中本机服务就绪 403 ms，Playwright 新建 Chromium 页面/首次加载 405 ms | 706 ms 总耗时（Electron + 子进程服务 + 窗口加载） |
| 运行时版本 | Chromium 161.0.8219.4（验证用 Playwright 浏览器） | Electron 45.8.3（Chromium 156.0.8078.159、Node 24.24.0） |
| 新增运行时依赖 | 0 个包；复用根项目锁文件与已安装的 Node.js 24、现有浏览器（验证脚本自身的 `@playwright/test@1.66.1` 仅属测试工具） | `electron@45.8.3` 自身及 12 个传递运行时依赖（共 13 个运行时包）；原型目录另声明 3 个 Playwright 测试包 |
| 安装体积 | 原型源码 40,296 B（5 个文件、1,259 行）；无额外运行时安装体积 | Electron 二进制 376,418,163 B（83 个文件）；原型 `node_modules` 408,967,518 B（767 个文件，含验证用 Playwright） |
| 维护成本 | 无新增第三方运行时依赖；自动更新依赖用户浏览器与 Node 24；需维护本地绑定地址与文件选择边界 | 额外承担 Electron/Chromium/Node 版本升级、安全更新、二进制分发与安装器；复用同一页面时桌面壳仅 56 行 / 1,583 B |
| 键盘可用性 | 上传后的审阅与确认流程键盘可达；Web 计算焦点轮廓 `solid 3px`；焦点在重新预览后保留、应用后移至 live 结果区 | 同页面同样通过全部键盘/焦点断言（计算焦点轮廓 `solid 2.4px`）；无额外桌面快捷键或原生菜单（原型移除应用菜单） |
| 审阅体验 | 浏览器标签页内完成选择、预览、诊断、审批、冲突与批次确认；无安装/窗口切换成本 | 独立应用窗口；同一页面与流程，体验等价，未观察到审阅优势 |
| 分发与启动取舍 | 需管理员本机已有 Node.js 24（导入工具本身已要求）和浏览器；启动本机服务即可用，无打包步骤 | 可封装为独立桌面应用，但需要为每个平台打包、分发约 376 MB 运行时；原型未生成安装包 |

**启动结论的边界：** Web 总耗时包含验证脚本冷启动一个全新 Chromium 的开销，属较保守的首次使用测量；日常复用已打开浏览器时只承担本机服务约 0.40 s 的冷启动。桌面封装本次只测量开发态 Electron 窗口启动，未构建安装器。两者启动处于同一量级，**不是选型决定因素**；分发体积、依赖升级面和是否引入第二套运行时是主要差异。

## 共享核心契约观察（对正式界面的影响）

原型验证时共享核心的公开契约为：
- `previewImportBatch(files, { workspace })` 只接收 `workspace`，不能为单个条目传入 `publishAttachments`、`id`、`slug`、`overwrite`、`original` 等逐项选项。
- `applyImportBatch(batch, decisions, { workspace })` 只接受批次预览生成的同一份不可变批次与逐项确认/跳过决定；不能应用逐项重新预览后的单文件计划。
- 单文件 `previewImport(file, { workspace, publishAttachments, id, slug, overwrite, ... })` 与 `applyImport(plan, { workspace, confirm })` 支持逐项审批、换新 ID/地址、覆盖与单个确认。

因此原型中：
- 批次预览、阻断项跳过与原子批次确认直接使用 `previewImportBatch` + `applyImportBatch`。
- 附件逐项审批后重新预览与目标冲突改 ID/地址必须使用单文件 `previewImport` 重新生成计划，标记批次已过期并禁用旧的批次应用，随后用 `applyImport` 以新 `integrity` 单独确认。
- 这证明两类能力都能通过共享核心完成，但正式界面（工单 22）需要先扩展共享核心批次契约，才能在同一次批次中混合逐项审批/冲突解决与批次确认；建议扩展方向是允许批次输入携带逐项 `PreviewOptions`，或提供经共享校验封装的“从独立计划组合/刷新批次”入口，并补充相应核心测试。正式界面不得在界面层复制解析、基线、冲突或事务写入逻辑。

## 选定理由与正式界面需保留的关键交互

选择轻量本地 Web UI：
- 复用现有导入工具必需的 Node.js 24 与根项目依赖，不引入约 376 MB Electron 运行时与 13 个运行时包的持续升级责任。
- 浏览器原生文件夹选择可保留 Markdown 相对附件路径；上传后的审阅与确认交互已验证键盘可达、焦点可见。
- 桌面封装只是同一页面的额外外壳，本次实测在启动、键盘与审阅体验上没有带来可验证增益，却显著增加分发与维护成本。

正式界面需保留：
1. 真实文件夹选择并保留相对路径；Markdown 相对附件作为伴随文件解析且默认仅本机、逐项明确批准后才公开。
2. 逐文件独立状态、完整保留/带警告降级/明确不支持、可定位诊断、冲突目标、附件公开状态与转换预览；预览阶段绝不修改工作区。
3. 阻断项不能确认，只能跳过或修正后重新预览；管理员必须为每个文件明确选择确认或跳过；批次应用保持单一原子操作并列出写入路径。
4. 重新预览必须使用共享核心生成新的不可变计划与 `integrity`，旧批次/旧计划失效后不得应用；应用只使用已审阅计划，不重新解析源文件。
5. 键盘可完整操作、跳转链接、字段集/图例与显式标签、3px 可见焦点轮廓、`aria-live` 状态与结果播报，以及重新预览后保留焦点、应用完成后焦点移至结果区域。
6. 正式界面的 Markdown 预览应复用站点现有渲染与安全处理，不照搬原型的 `<pre>` 展示；正式界面提供的逐项选项与批次组合方式必须以扩展后的共享核心契约为准（见上节）。

## 实测与尚待验证的范围

**已实测（本机 Windows x64、Node.js 24.15.0，两候选各 5 次启动 + 4 个流程）：** 四类格式与相对附件合成样例的真实文件夹选择；批次预览、诊断、附件默认非公开、冲突目标；阻断项跳过与原子批次确认；Markdown 附件逐项批准后重新预览与单文件确认；冲突改新 ID/地址、显式覆盖后重新预览与单文件确认；应用后工作区内容校验与隐私边界；上传后全部审阅操作的键盘可达性、可见焦点、焦点转移；Web 与 Electron 冷启动、依赖体积与源码规模。

**尚待验证（不本工单结论）：**
- 未生成 Electron 安装包、签名、自动更新或跨平台分发产物；桌面结论基于开发态 Electron 窗口实测。
- 文件选择验证由 Playwright 设置真实文件夹上传完成，未自动化驱动 Windows/macOS 原生文件选择对话框；键盘流程从文件选择后开始覆盖。
- 未做屏幕阅读器（如 NVDA）人工播报测试；未在 Firefox/Safari 验证 `webkitdirectory` 行为。
- 未覆盖真实大文件、批量上限与附件总量限制（由工单 21 测量并在正式界面展示）；未覆盖写入中途失败恢复的界面报告、工作区锁占用、并发或真实用户文档。
- 正式界面混合“逐项审批/冲突解决 + 批次确认”的共享核心扩展、相应核心测试与浏览器流程测试属于工单 22；本原型的单文件应用分支不替代该交付。
- 原型仅在隔离临时工作区运行并清理临时数据，不提交任何真实原件、私有资料或用户数据。
