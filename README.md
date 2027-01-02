# computer-science-roadmap

面向中文学习者的计算机学习路径与资源导航平台。

当前仓库包含公开站点、统一学习路径模型、Java 后端样板学习路径、可复用知识点、学习资源浏览、构建期静态全站搜索和本地文档导入工具。

## 本地开发

```sh
npm install
npm run dev
```

全站搜索依赖 `npm run build` 在构建期生成的 Pagefind 索引。本地体验生产搜索时运行 `npm run build` 后执行 `npm run preview`。

## 本地导入

使用 Node.js 24，在项目根目录安装依赖后运行。浏览器界面和命令行使用同一个导入核心。

### 浏览器审阅

```sh
npm run import:ui
```

打开终端显示的 `http://127.0.0.1:<临时端口>/`。服务只监听本机。默认写入当前项目，也可以用 `npm run import:ui -- --workspace "../另一个项目"` 指定已有工作区。按 Ctrl+C 退出。

1. 选择一份或多份 Markdown、TXT、文本型 PDF、DOCX。Markdown 带相对路径附件时选择包含原文和附件的文件夹。每份支持格式的文件都会列入批次，只用作附件的文档可跳过其知识点导入计划。新选择会替换当前批次。
2. 逐份核对正文、Markdown 源文、目标和诊断。原件仅留在本机。要公开附件，逐项勾选。目标冲突时可改用新 ID 和规范地址，或填写已有 ID 和原地址并勾选覆盖。修改后点击「重新预览」，重新核对变更的计划。
3. 为每份计划选择「确认导入」或「跳过」。阻断项需修正后重新预览或明确跳过。点击「应用批次」后，共用核心才一次写入已确认的知识点和获批附件，并列出相对路径。导入只写本地工作区，发布沿用文末的 Git 流程。
4. 应用失败时核对恢复结果。若回滚未完成，按提示检查工作区中的备份目录。修正后重新预览并确认。服务只保留当前批次，重新打开页面需再次选择文件。

「导入限制」显示共享核心的当前上限。浏览器整次请求（含伴随文件和表单头）另有 75 MiB 传输预算，超出时请缩小所选范围。单份文档超出解析上限时可在批次内跳过该项。

### 命令行单文件预览与确认

预览只读取原件和内容集合，将完整计划以 JSON 输出到终端。

```sh
npm run --silent import -- preview "../笔记/事务隔离.md" --id point:tx --slug transaction-isolation
```

Markdown 使用 UTF-8，相对图片和链接从原文件目录及其子目录解析。TXT 支持 UTF-8、带 BOM 的 UTF-16 LE/BE 和 GB18030。普通文本型 PDF 提取标题、段落、列表、带清晰网格的简单表格、多栏正文、外部链接、位图和嵌入文件；扫描型 PDF、加密、损坏、可编辑表单和 XFA 会被阻断，多栏、复杂表格、低置信标题、链接歧义和矢量插图会产生带页码的诊断。DOCX 按 [ADR-0008](docs/adr/0008-docx-parsing-contract.md) 提取中文标题层级、段落、嵌套列表、简单表格、超链接、基本文字格式和图片；浮动图片、文本框与复杂表格降级并报告定位到段落或表格的诊断，修订记录、公式、脚注、嵌入对象、批注、不支持的图形和损坏文件会被阻断，缺少图片或链接关系会产生降级诊断。可用 `--title`、`--summary`、`--difficulty` 调整草稿，`--workspace` 指定目标项目。退出码 `0` 表示就绪，`1` 表示有警告，`2` 表示阻断或参数错误。诊断列出文件名和可定位的原文行号、PDF 页码或 DOCX 段落/表格序号。

在 PowerShell 中将计划存到项目外的临时目录，核对正文、目标路径、公开范围和诊断后，单独执行确认命令。

```powershell
$plan = Join-Path $env:TEMP 'transaction-plan.json'
node scripts/import-document/cli.ts preview '../笔记/事务隔离.md' --slug transaction-isolation | Set-Content -Encoding utf8 $plan
Get-Content -Raw -Encoding utf8 $plan
```

复制刚才审阅的 `integrity` 值，替换下方的占位符。

```powershell
node scripts/import-document/cli.ts apply $plan --confirm '<integrity>'
```

跳过时使用 `apply $plan --skip`。计划或目标变动后需要重新预览。新建时用 `--id` 和 `--slug` 选择空闲的 ID 和地址。更新时预览命令加 `--overwrite --id point:tx`，沿用原文件、规范地址、前置和关联关系。

原件默认仅留在本机。预览时指定 `--original repository` 会批准将 Markdown、TXT、PDF 或 DOCX 原件写入公开仓库的 `originals/`。指定 `--original public` 会批准将原件写入 `public/attachments/originals/` 供网站下载。这两种计划中都包含原件字节，请在本机保管计划文件。原件留存与从文档中提取附件的公开审批相互独立。

### 命令行批量导入

`batch-preview` 一次只读预览至少两个 Markdown、TXT、普通文本型 PDF 或 DOCX 文件，为每个文件保留独立计划、诊断和状态。批次预览只接受 `--workspace`，原件仅本地留存，附件保持非公开；需要公开原件或附件时先单独预览对应文件。

```sh
npm run --silent import -- batch-preview "../笔记/事务.md" "../笔记/索引.txt" --workspace .
```

批次中每个条目都有从 `0` 开始的序号、`confirmable` 或 `blocked` 状态，以及包含诊断和目标基线的 `plan`。整体退出码 `0` 表示全部就绪，`1` 表示仅有警告，`2` 表示至少一个文件被阻断。

把批次 JSON 保存到本机后，为每个条目明确选择确认或跳过。阻断条目不能确认；跳过不会写入，也不计为失败。批次内发生冲突或任一确认计划无法应用时，整个已确认批次都不会留下部分写入。

```sh
node scripts/import-document/cli.ts batch-apply ../batch.json --confirm "0=<第 0 项的 integrity>" --skip 1
```

### 文档附件

预览列出每个 Markdown 相对引用、PDF 提取出的位图与嵌入文件或 DOCX 提取出的图片的来源行号、PDF 页码或段落位置和附件信息。默认仅保留图片说明、图注和链接文字，不写入公开目录。需要发布时，从 `attachments` 中复制对应的 `id`，为每项增加一次 `--publish-attachment` 后重新预览。核对改写后的链接，再用新计划的 `integrity` 确认。原件留存与附件公开分别选择。

```sh
npm run --silent import -- preview "../笔记/事务隔离.md" --slug transaction-isolation --publish-attachment "<附件 ID>"
```

支持 PNG、JPEG、GIF、WebP、PDF 和 UTF-8 编码的 TXT、CSV。已批准文件写入 `public/attachments/`，元数据写入 `src/content/attachments/`。缺失的相对引用需要先修正再应用。

### 导入限制

单个原始文件与单个附件不超过 1 MiB；DOCX 解压后的全部条目（含 XML 与嵌入媒体）总量不超过 4 MiB；单次批量最多 10 个文件；`public/attachments/`（含公开留存原件）与 `originals/` 中附件和留存原件的总量不超过 64 MiB，元数据 JSON 不计入。限制在读取、解析或写入前检查：超限计划返回带文件名、行号（适用时）、`limitBytes` 与 `actualBytes` 的阻断诊断（`SOURCE_TOO_LARGE`、`ATTACHMENT_TOO_LARGE`、`DOCX_EXPANDED_TOO_LARGE` 或 `ATTACHMENT_TOTAL_TOO_LARGE`），CLI 退出码为 2；批次数量超限直接失败且不解析任何文件。应用前会在工作区锁内按实际确认的写入复核附件总量，共享附件只计一次，跳过条目和已有同内容附件不计新增字节，失败时不留下部分写入。限制依据、GitHub 官方约束和四格式实测见 [ADR-0010](docs/adr/0010-import-file-batch-and-attachment-limits.md) 与 [实测报告](docs/import-limits-proof/README.md)。

### 无引用附件检查与清理

无引用附件是 `src/content/attachments/` 中声明的附件，其在知识点 `attachmentIds` 和正文 Markdown 链接或图片中都没有有效引用。报告只读，不修改或删除任何文件，也不清理未知文件、`public/attachments/originals/` 中的公开原件或仓库留存原件。

```sh
npm run --silent import -- unreferenced-report --workspace .
```

报告列出每个无引用附件的 ID、元数据路径、公开文件路径和当前文件摘要，并带有 `integrity` 标识。核对报告后，只有独立的显式删除命令才会删除报告中列出的元数据与对应公开文件，其他内容保持不变。删除前会在工作区锁内重新核对最新引用与文件状态；报告之后新增了引用或文件发生变化时，命令会拒绝并要求重新生成报告。

```sh
node scripts/import-document/cli.ts unreferenced-delete ../cleanup-report.json --confirm '<报告 integrity>' --workspace .
```

## 验证

```sh
npm run verify
```

该命令依次执行内容完整性测试、导入测试、Astro 类型检查、生产构建、构建后站内链接检查和 Chromium 浏览器烟雾测试。

PDF 解析方案与支持契约由隔离原型单独验证。运行 `npm run proof:pdf` 会安装原型依赖、解析固定合成中文样例、比较三个真实解析器并更新证据。导入工具按该契约支持普通文本型 PDF；扫描型 PDF 不执行 OCR，明确判定为不支持。

DOCX 解析方案与支持契约由隔离原型单独验证。运行 `npm run proof:docx` 会安装原型依赖、解析固定合成中文样例、比较三个真实解析器并更新证据；运行 `npm run proof:docx:fixtures` 重新生成合成样例。共享导入核心直接依赖根项目锁定的 `fflate@0.8.4` 与 `@xmldom/xmldom@0.9.12`，不依赖原型目录的 `node_modules`。

本地界面形态由工单 20 的一次性原型验证并选定为轻量本地 Web UI，理由、取舍与关键交互见 [ADR-0009](docs/adr/0009-local-ui-shape.md) 和 [验证报告](docs/local-ui-proof/README.md)。运行 `npm run proof:local-ui` 会在隔离原型目录安装验证脚本的 `@playwright/test` 与 Electron 桌面候选依赖，用同一共享导入核心和 Markdown、TXT、PDF、DOCX 合成样例比较轻量 Web UI 与桌面封装的启动、分发、维护、键盘与审阅证据并更新结果文件；确认写入只发生在隔离临时工作区，不影响根项目 `npm ci` 与 `npm run verify`。运行前需已安装根项目依赖与 Playwright Chromium（与 `npm run verify` 相同）。

导入限制由 `npm run proof:import-limits` 实测并更新 [实测报告](docs/import-limits-proof/README.md) 与 `docs/import-limits-proof/results.json`：脚本只在系统临时目录生成 Markdown、TXT、PDF、DOCX 合成大样例，通过共享导入核心测量单文件与批次耗时、峰值内存、工作区和附件实际体积，结束后删除全部临时样例，不向仓库写入大文件。限制值与执行点见 [ADR-0010](docs/adr/0010-import-file-batch-and-attachment-limits.md)。

## 部署

推送到 `main` 后，GitHub Actions 会验证并发布站点到：

https://hanxcode.github.io/computer-science-roadmap/
