# 中文 DOCX 解析验证

工单 17 选用 **`fflate@0.8.4` + `@xmldom/xmldom@0.9.12`**，由有界 OOXML 结构适配层读取 DOCX。三个候选在基础样例上都读出了 24/24 个中文短语、标题、列表、3×3 表格、链接、内嵌图片和四种基本格式；选定方案额外把浮动图片、文本框、复杂表格、修订、公式、脚注和损坏文件区分为带警告降级或明确不支持，并输出干净的 GFM Markdown。工单 18 将按 [ADR-0008](../adr/0008-docx-parsing-contract.md) 接入共享导入流程。

## 复现

在仓库根目录用 Node.js 24 运行 `npm run proof:docx`。命令在 `prototype/` 内按锁文件安装依赖，校验 5 份 DOCX 的字节数和 SHA-256，运行三个解析方案各 5 次，断言支持契约并更新 [逐次测量和解析结果](prototype/evidence/results.json)。原型依赖只用于本地验证，不影响根项目 `npm ci` 与 `npm run verify`。

运行 `npm run proof:docx:fixtures` 可重新生成 5 份 [合成样例](fixtures/README.md) 和 [清单](fixtures/manifest.json)。样例使用固定时间戳 2027-01-01、确定性 OOXML 与纯 Node PNG 图形。本次环境重复生成两次，5 份文件哈希逐字节一致。

固定样例共 5 份，其中 4 份可打开的 DOCX 已用 Microsoft Word 16.0（Windows x64）导出 PDF 并用 PyMuPDF 1.28.2 逐页栅格检查，每份 1 页；[render-evidence.json](render-evidence.json) 记录页数、每页图像指纹、提取文字与检查结果。损坏样例不参与渲染。渲染限制见下文。

## 固定样例与选定方案的结果

| 文件 | 检查内容 | 结果 |
| --- | --- | --- |
| [preserved-basic.docx](fixtures/preserved-basic.docx) | 中文标题层级、段落、嵌套无序列表、有序列表、基本格式、内嵌图片与图注、两个外部链接、3×3 表格 | 完整保留，无诊断。标题层级 1/2/2，7 个列表项，3×3 表格逐格一致，360×110 PNG 598 B，四个链接/格式与两处链接 URI 正确 |
| [degraded-layout.docx](fixtures/degraded-layout.docx) | `wp:anchor` 浮动图片、含 `mc:AlternateContent`（Choice + VML Fallback）的文本框、图注 | 降级。提取 320×120、562 B 浮动图片并报告 `FLOATING_IMAGE`；文本框原文在 XML 中出现 2 次，输出 1 次，转为块引用并报告 `TEXT_BOX`；6 个短语完整保留 |
| [degraded-complex-table.docx](fixtures/degraded-complex-table.docx) | 跨两列合并表头与纵向合并两行的复杂表格 | 降级。报告 `COMPLEX_TABLE`，纵向合并续行补全为“服务”，按行输出 3 条列表，全部 10 个短语保留 |
| [unsupported-content.docx](fixtures/unsupported-content.docx) | 修订插入/删除、公式、脚注 | 明确不支持。报告 2 条 `UNSUPPORTED_REVISION`、`UNSUPPORTED_EQUATION`、`UNSUPPORTED_FOOTNOTE`，整份判定阻断；同级正文与修订插入文字保留在预览供排查，公式 `E=mc²` 与脚注正文不进入 Markdown，删除文字不进入正文 |
| [corrupt-not-docx.docx](fixtures/corrupt-not-docx.docx) | 非 ZIP 文本文件 | 明确不支持。报告 `CORRUPT_DOCX`，正文与 Markdown 为空 |

## 三种方案的实测比较

| 维度 | OOXML 适配层（fflate + @xmldom/xmldom） | `mammoth@1.13.1` + `turndown@7.2.5` + `turndown-plugin-gfm@1.0.2` + `htmlparser2@12.0.0` | `officeparser@8.9.1` |
| --- | --- | --- | --- |
| 基础样例短语命中 | 24/24 | 24/24 | 24/24 |
| 标题、列表、简单表格、链接、内嵌图 | 3 个标题（1/2/2）、7 个列表项、3×3、2 链接、360×110 598 B 图片 | 同左；下划线需 `u => u` 映射，图注需 styleMap 消除警告 | 同左；AST 结构完整，格式集合包含标题与链接样式 |
| 基本格式 | 粗体、斜体、下划线、删除线均保留 | 配置后四项均保留；默认忽略下划线 | 四项均保留 |
| 基础样例 Markdown | 干净 GFM（含规范 3×3 表格）、2 空格嵌套、`__docx__/` 占位 | 标题/列表/链接/格式干净，但表格单元格因 `<p>` 展开为多行并夹杂空行，GFM 表格不可靠；4 空格嵌套、`_` 斜体、附件占位 | frontmatter + `{#锚点}` + `<div>` 包裹 + data URI 图片 |
| 浮动图片 | 提取同字节，`kind=floating`，`FLOATING_IMAGE` | 提取同字节，无浮动区分，无警告 | 提取同字节，无浮动区分，无警告 |
| 文本框与重复回退内容 | 只取 Choice，文本输出 1 次，块引用，`TEXT_BOX` | 取 Fallback，输出 1 次，普通段落，无警告 | 输出 1 次，AST 为 `drawing`，Markdown 落为 HTML div，无警告 |
| 复杂表格 | `COMPLEX_TABLE`，补全纵向合并值，按行列表 | 无警告；检测到 HTML 合并属性，但 GFM 输出单元格空行与多行断裂更严重，合并结构丢失 | 无警告；Markdown 保留原始 HTML `<table>` 的 colspan/rowspan |
| 修订、公式、脚注 | 分别报告 `UNSUPPORTED_REVISION`、`UNSUPPORTED_EQUATION`、`UNSUPPORTED_FOOTNOTE`，阻断；公式与脚注不进入 Markdown | 仅公式产生泛化 `MAMMOTH_WARNING`；脚注转为列表链接；修订无警告 | 无警告；公式输出 `$$ E=mc² $$`，脚注输出 `[^1]` 与 HTML div |
| 损坏文件 | `CORRUPT_DOCX`，空正文 | 异常包装为 `CORRUPT_DOCX`，空正文 | 异常包装为 `CORRUPT_DOCX`，空正文 |
| 耗时中位数 | 65.51 ms | 166.36 ms | 215.38 ms |
| 进程峰值 RSS 中位数 | 68,808 KiB | 84,044 KiB | 102,940 KiB |

每种方案运行 5 次并核对结果一致性。每次启动独立 Node 进程，计时从动态加载解析库到 5 份文件全部读取、解析、结构转换和哈希计算完毕；进程启动与结果 JSON 序列化不计入耗时。内存采用 `process.resourceUsage().maxRSS`。测量环境为 Node.js 24.15.0、Windows x64、Intel Core i7-14650HX。officeparser 要求 Node `>=24.22.1`（或 22.23.4 / 26.12.1），本机 Node 24.15.0 触发 `EBADENGINE` 警告。mammoth 方案由 mammoth、turndown、turndown-plugin-gfm 与 htmlparser2 四个包组成；附件提取在本组样例中指内嵌图片，三个候选均核对原始图片字节 SHA-256，未包含 OLE 嵌入文件样例。

## 渲染与逐页检查

按照 documents 技能要求逐页检查最终合成样例。本机未安装 LibreOffice 或 Bundled 渲染器，使用已安装的 **Microsoft Word 16.0**（Windows x64，`WINWORD.EXE` Office16）通过 COM 打开每份可打开 DOCX 并 `ExportAsFixedFormat` 导出 PDF；再用 **PyMuPDF 1.28.2** 以 120 DPI 栅格化为 PNG（993×1404 像素）并逐页查看。检查结果：

- `preserved-basic.docx`：1 页。标题层级、正文、粗体/斜体/下划线/删除线、两级无序列表、有序列表、内嵌示意图、居中图注、两个蓝色下划线链接和 3×3 表格均可见；无裁切、重叠或乱码。
- `degraded-layout.docx`：1 页。标题、正文、浮动柱状图、图注、文本框（或橙色边框内两行中文）、文本框外正文均可见，无重叠与裁切。
- `degraded-complex-table.docx`：1 页。跨两列表头“延迟指标”和纵向合并的“服务”单元格渲染正确，全部单元格文字与说明清晰。
- `unsupported-content.docx`：1 页。标题、正文、修订后的插入文字、居中公式 `E = mc²`、带右上角标 1 的脚注引用与页面底部脚注均可见。Word 最终视图隐藏删除文字，结构检查以 OOXML 中的 `w:ins`/`w:del` 为准。
- `corrupt-not-docx.docx`：非有效压缩包，无法在 Word 打开，不参与渲染；由解析校验确认为 `CORRUPT_DOCX`。

限制：渲染由 Microsoft Word 16.0 在本机 Windows 字体环境（Microsoft YaHei、Calibri）下完成，未在 LibreOffice 或其他平台复核；Word 版本、字体或平台变化可能改变分页与像素指纹。中间 PDF 与 PNG 仅在临时目录，不进入仓库；保留的 [render-evidence.json](render-evidence.json) 记录页数、每页尺寸、PNG SHA-256、Word 渲染提取文字与逐页检查结论。

## 选型结论

选定 **fflate 0.8.4 + @xmldom/xmldom 0.9.12** 与 OOXML 结构适配层。mammoth 在标题、列表、链接和基本格式上转换可用，但表格 Markdown 输出在基础与复杂样例中均出现单元格空行/多行断裂，并静默抹平浮动图片、文本框和复杂表格且缺少修订/脚注诊断；officeparser 结构 AST 可用，但 Markdown 混入多种非契约语法且对降级/不支持内容零诊断。选定方案的两个 MIT 依赖无传递依赖，耗时与内存最低，并能按固定样例给出完整保留、带警告降级与明确不支持的确定性诊断。完整契约、已知限制与工单 18 要求见 [ADR-0008](../adr/0008-docx-parsing-contract.md)。
