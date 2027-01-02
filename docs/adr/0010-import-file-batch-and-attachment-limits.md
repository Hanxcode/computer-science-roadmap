# 限制导入文件、批次数量与仓库附件总量

状态：已接受

工单 21 通过四种格式的真实解析、内存与工作区实测，以及 GitHub 官方约束确定导入上限。超限在解析或写入前被识别为可定位诊断，供共享计划、CLI 和后续本地界面复用。

## 决定

配置集中在 `scripts/import-document/limits.ts`。

| 限制 | 值 | 依据 |
| --- | --- | --- |
| 单个原始文件与单个附件 | 1,048,576 字节（1 MiB） | 与 GitHub 推荐的单对象上限 1 MB 一致；实测 Markdown 在 1 MiB 时完整确认流程中位数为 17,273 ms、峰值 RSS 1,060,256 KiB，已是本地交互可接受上限 |
| 单次批量文件数 | 10 | 覆盖已验证的 7 文件界面流程；顺序预览 10 文件混合批次中位数 7,726 ms、峰值 RSS 1,033,428 KiB；防止并发解析线性放大内存 |
| 仓库附件与留存原件总量 | 67,108,864 字节（64 MiB） | 为单个文件上限的 64 倍；约为 GitHub Pages 发布站点 1 GB 上限和仓库建议 1 GB 的 6.25%，为站点资源与 Git 历史保留余量 |
| DOCX 解压后全部条目（含 XML 与嵌入媒体）总量 | 4,194,304 字节（4 MiB） | 4 MiB 级别 XML 实测解析 815 ms、峰值 RSS 511,832 KiB；避免压缩率高的 DOCX 在 DOM 解析阶段膨胀到数 GB；限制覆盖全部 ZIP 条目，与文档描述一致 |

计入“仓库附件与留存原件总量”的是 `public/attachments/`（含 `public/attachments/originals/`）与 `originals/` 下的实际文件字节；`src/content/attachments/` 内的元数据 JSON 不计入。`--original repository` 和 `--original public` 批准留下的原件同样计入，因为二者都会进入公开仓库或发布站点。

## GitHub 官方约束来源

检索日期：2027-01-02。

- [About large files on GitHub](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github)：添加或更新超过 50 MiB 的文件会收到 Git 警告，超过 100 MiB 会被阻止；浏览器上传单个文件上限 25 MiB；仓库体积建议保持小于 1 GB，强烈建议小于 5 GB。
- [Repository limits](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits)：单对象大小建议上限 1 MB，强制执行上限 100 MB；仓库磁盘大小建议上限 10 GB；推送大小强制执行上限 2 GB；程序生成的派生文件应保存在 Git 之外。
- [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)：GitHub Pages 源仓库建议上限 1 GB；已发布站点不得大于 1 GB；部署超过 10 分钟会超时。

## 实测结果

可复现命令：`npm run proof:import-limits`。脚本 `scripts/measure-import-limits.ts` 在系统临时目录生成确定性的 Markdown、TXT、PDF 与 DOCX 样例，通过共享导入核心的 `previewImport`、`applyImport`、`previewImportBatch` 在独立 Node 进程中测量，结束后删除全部大样例，只把汇总写入 `docs/import-limits-proof/results.json`；仓库不保存大样例。测量环境：Node.js v24.15.0、Windows 10.0.26300 x64、Intel Core i7-14650HX、16,547,704 KiB 内存；单项重复 3 次取中位数，Markdown 超限阅读器压力项重复 1 次。完整逐次数据见 [results.json](../import-limits-proof/results.json)。

| 样例 | 状态 | 源文件字节 | 耗时 | 峰值 RSS（KiB） | 工作区字节 | 附件字节 |
| --- | --- | --- | --- | --- | --- | --- |
| Markdown 1 MiB + 256 KiB 已批准附件 | ready | 1,048,576 | 17,273 ms（草稿预览 3,429 / 批准后重预览 8,599 / 应用 5,283） | 1,060,256 | 1,311,194 | 262,144 |
| TXT 1 MiB | ready | 1,048,576 | 32 ms | 123,796 | 1,048,976 | 0 |
| 文本型 PDF ≈1 MiB + 347 KiB 嵌入附件 | ready | 1,048,064 | 3,107 ms | 508,132 | 829,286 | 347,358 |
| DOCX ≈1.01 MiB（含 1,011,650 B PNG） | ready | 1,013,315 | 76 ms | 145,396 | 1,012,574 | 1,011,650 |
| DOCX 解压后接近 4 MiB 全部条目 | ready | 138,642 | 815 ms | 511,832 | 3,275,311 | 0 |
| 10 文件混合批次（Markdown/TXT/PDF/DOCX） | warning（附件默认非公开） | ≈10 MiB | 7,726 ms | 1,033,428 | 0 | 0 |
| 固定中文 PDF/DOCX 样例（6 份） | 2 ready / 4 warning（多栏、标题不确定、浮动图片、文本框、复杂表格按预期降级） | 5,065–33,331 | 33–175 ms | 116,476–148,064 | 475–9,462 | 0–7,758 |
| 四种格式分别超过单文件上限 1 字节 | blocked `SOURCE_TOO_LARGE` | 1,048,577 | 9–11 ms | 114,956–115,408 | 0 | 0 |
| DOCX 解压后超过 4 MiB | blocked `DOCX_EXPANDED_TOO_LARGE` | 155,892 | 11 ms | 115,404 | 0 | 0 |
| 11 文件批次 | 拒绝 `BATCH_TOO_LARGE` | ≈11 MiB | <1 ms | 114,152 | 0 | 0 |
| 仅阅读器解析 2 MiB Markdown（策略会提前拒绝） | 压力项 | 2,097,152 | 5,513 ms | 914,132 | — | — |

实测含义：Markdown 与 DOCX 是内存和时间的主要风险，TXT 可忽略，PDF 居中；超限拒绝在读取或解析前完成，耗时与基线进程加载相当。批量预览由并发改为顺序执行，避免多个接近上限的 Markdown 同时解析。未在仓库内保存任何生成的大样例。

## 执行位置

- **源文件上限**：`previewImport` 在读取前 `stat` 源文件，超过上限直接返回阻断计划，诊断 `SOURCE_TOO_LARGE`（`source` 为源文件名，带 `limitBytes`、`actualBytes`），不调用解析器。
- **单个附件上限**：`prepareAttachments` 对本地引用先 `stat`、对解析器提取的字节先检查长度，超过上限报告 `ATTACHMENT_TOO_LARGE`，定位到源文件名与引用行号。
- **DOCX 解压上限**：`readDocx` 先用不解压内容的 `unzipSync` 中央目录遍历累计全部条目（含 XML 与嵌入媒体）的 `originalSize`，超过预算直接返回 `DOCX_EXPANDED_TOO_LARGE` 并携带完整 `actualBytes`，不进入解压或 XML DOM 解析。
- **批次数量上限**：`previewImportBatch` 在开始任何文件预览前检查数量，超过时抛出 `ImportLimitError`（`code: BATCH_TOO_LARGE`）；CLI 捕获后以退出码 2 失败且不输出批次。批次内单个超限文件只阻断自身条目，可跳过并应用其余条目。
- **总量预览诊断**：`previewImport` 扫描工作区当前用量，只计入计划中已批准附件和留存原件的实际写入；同摘要已有附件不重复计算。超过总量上限时计划带 `ATTACHMENT_TOTAL_TOO_LARGE` 阻断诊断（带 `limitBytes`、`actualBytes`）。
- **应用前锁内复核**：`commitPlans` 在 `.import-document.lock` 内重新扫描当前用量，并按实际确认计划的去重写入计算最终总量：共享附件只计一次、跳过条目不计、已有同内容附件计 0 增量、显式覆盖按新字节减旧字节计算、留存原件计入。超限时在事务写入前抛出 `ImportLimitError`（错误信息列出涉及文件），不留下部分写入。旧版本 plan 仍在应用前复核单个附件/留存原件大小与总量。
- **批次组合总量**：工单 22 为 `previewImportBatch` 增加逐项选项。多份可确认计划合计才超限时，核心按预期写入路径去重，为相关计划附加 `ATTACHMENT_TOTAL_TOO_LARGE` 警告并列出涉及文件和预计用量。管理员可以跳过部分条目，或调整审批后重新预览。应用时由锁内复核按实际确认项确定是否超限。命令行 `batch-preview` 仍使用默认的仅本机选项。
- **本机传输预算**：浏览器预览请求按 64 MiB 附件、10 份各 1 MiB 原件和 1 MiB 表单余量设置总计 75 MiB 的接收上限。超出时服务提示缩小选择范围。预算内的文件由共享核心逐项诊断。

## 兼容与影响

- 计划与批次结构保持 `version: 1` 不变，只增加可选诊断字段 `limitBytes` 与 `actualBytes`；工单 21 之前保存的正常计划仍可原样校验与应用。
- 诊断代码与 `ImportLimitError` 是共享契约，工单 22 的本地界面直接展示计划诊断和错误信息，不复制限制计算。
- 超限判断只读文件元数据与计划内的实际写入；测量脚本与生成样例不进入生产构建、`npm ci` 或 `npm run verify` 的必要路径。
- 限制值由代码常量统一导出，修改后需重新运行 `npm run proof:import-limits`、`npm run test:import` 并复核本 ADR 与 [验证报告](../import-limits-proof/README.md)。
