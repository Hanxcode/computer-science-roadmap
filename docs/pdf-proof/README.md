# 中文 PDF 解析验证

工单 15 选用 **PDF.js 6.5.438**。三个候选都读出了固定样例的中文内容。PDF.js 适配层能按栏重排文字、识别合并表头，并提取图片与嵌入文件。工单 16 将按 [ADR-0007](../adr/0007-pdf-parsing-contract.md) 接入共用导入计划。

## 复现

在仓库根目录用 Node.js 24 运行 `npm run proof:pdf`。命令在 `prototype/` 内按锁文件安装依赖，校验六份 PDF 的字节数、SHA-256 和首页标题区可见像素，运行三个解析方案并更新 [逐次测量和解析结果](prototype/evidence/results.json)。任一断言失败都会以非零状态退出。原型依赖只用于本地验证。

运行 `npm run proof:pdf:fixtures` 可重新生成六份 [合成样例](fixtures/README.md) 和 [清单](fixtures/manifest.json)。使用固定日期和静态 Noto Sans SC Regular 字体。在本次环境重复生成两次，六份文件逐字节一致。字体、渲染器或运行平台变化时需重新核对渲染结果和指纹。

## 固定样例与选定方案的结果

| 文件 | 检查内容 | 结果 |
| --- | --- | --- |
| [preserved-basic.pdf](fixtures/preserved-basic.pdf) | 中文标题、段落、有序和无序列表、简单表格、图文、链接、嵌入文件 | 完整保留。3 个标题层级为 1、2、2，6 个列表项，3×3 表格逐格匹配，图注和可见链接文字保留 |
| [degraded-columns.pdf](fixtures/degraded-columns.pdf) | 逐行交错写入两栏，底部有通栏段落 | 降级。按左栏、右栏、通栏段落重排，报告一次 `MULTI_COLUMN_LAYOUT`。两个栏标题字号接近正文，各报告一次 `HEADING_UNCERTAIN` |
| [degraded-complex-table.pdf](fixtures/degraded-complex-table.pdf) | “延迟指标”跨两列，另有两行数据 | 降级。检测出列数变化、1 条局部竖线和重复的首列表头，报告 `COMPLEX_TABLE`。全部 15 个单元格按行转为列表 |
| [scan-only.pdf](fixtures/scan-only.pdf) | 只有一幅可见中文位图，文本层为空 | 明确不支持。报告 `SCANNED_PDF_UNSUPPORTED`，正文为空，跳过 OCR |
| [mixed-scan.pdf](fixtures/mixed-scan.pdf) | 第一页是正文，第二页只有图片 | 保留第一页供排查，第 2 页报告 `SCANNED_PDF_UNSUPPORTED`，阻断整份导入 |
| [layout-and-links.pdf](fixtures/layout-and-links.pdf) | 三栏正文、带网格的两列表格、两个同名链接 | 降级。三栏按栏重排并警告，表格逐格匹配，同名链接按注释位置分别指向请求量和耗时说明 |

## 三种方案的实测比较

| 维度 | PDF.js 适配层 | `pdf-parse@2.4.5` 公开 API | `@opendocsg/pdf2md@0.4.1` Markdown 输出和附件回调 |
| --- | --- | --- | --- |
| 基础样例短语命中 | 15/15 | 15/15 | 15/15 |
| 标题与列表 | 3 个标题，6 个列表项 | 无对应结构 | 11 个标题标记，其中 3 个为空，普通段落和表格行也被标为标题，列表项 0 个 |
| 简单表格 | 3×3 全部正确 | 3×3 全部正确 | 只剩文本 |
| 双栏 | 6/6 句，左栏后右栏 | 6/6 句，逐行交错 | 6/6 句，逐行交错 |
| 复杂表格 | 14/14 个不同值，识别合并并警告 | 14/14 个不同值，有原始行，缺少警告 | 14/14 个不同值，缺少表格结构 |
| 图片 | 720×220 RGBA，633,600 B | 重新编码的 PNG，7,962 B | Markdown 中无图片 |
| 超链接 | 保留文字与 URI | 保留文字与 URI | Markdown 中只剩文字 |
| 嵌入附件 | 1 个，66 B | 公开接口未提供 | `documentParsed` 回调取出 1 个，66 B，Markdown 中无引用 |
| 扫描页 | 0 字符，1 张图片 | 去掉分页标记后 0 字符，1 张图片 | 0 字符，Markdown 中无图片 |
| 混合页 | 标明第 2 页为扫描页 | 无逐页扫描诊断 | 无逐页扫描诊断 |
| 三栏、两列表格与同名链接 | 按栏，3×2 表格，两个 URI 正确 | 按栏，3×2 表格，两个 URI 正确 | 按栏，缺少表格和 URI |
| 耗时中位数 | 250.44 ms | 374.13 ms | 146.98 ms |
| 进程峰值 RSS 中位数 | 119,072 KiB | 162,716 KiB | 89,340 KiB |

每种方案运行 5 次并核对结果一致性。每次启动独立 Node 进程，计时从动态加载解析库到六份文件全部读取、解析、结构转换和计算指纹完毕。进程启动与结果 JSON 序列化排除在计时之外。内存采用 `process.resourceUsage().maxRSS`。测量环境为 Node.js 24.15.0、Windows x64、Intel i7-14650HX。各方案输出的结构不同，测量反映这组样例上的完整处理成本。

基础样例中的 `algorithm-checklist.txt` 在 PDF.js 和 pdf2md 回调中保持相同的字节数和 SHA-256。PDF.js 解码的图片单独核对像素指纹。原型将正文、图片和嵌入文件分开记录，工单 16 通过共用附件审批流程处理引用和公开范围。
