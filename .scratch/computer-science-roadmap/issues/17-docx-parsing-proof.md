# 17: 验证 DOCX 解析并确定支持契约

**What to build:** 建立固定中文 DOCX 样例集，比较可行解析方案，确定标题、列表、表格、图片、链接、基本格式和复杂排版的支持契约，并记录选定解析库与理由。

**Blocked by:** 11 — 交付 Markdown 与 TXT 导入预览

**Status:** done

- [x] 固定样例覆盖中文标题层级、段落、列表、表格、图片、超链接、基本格式、浮动图片和文本框。
- [x] 原型记录每类结构的完整保留、带警告降级或明确不支持结果。
- [x] 比较候选解析方案在中文结构提取、附件提取、可维护性和运行成本上的表现。
- [x] 选定解析库、支持契约、已知限制和验证证据被记录。

## Comments

- 2027-01-02 实现 `30d6b9b`。工单 17 选定 **`fflate@0.8.4` + `@xmldom/xmldom@0.9.12`** 与有界 OOXML 结构适配层，已记录[支持契约](../../../docs/adr/0008-docx-parsing-contract.md)、[验证报告](../../../docs/docx-proof/README.md)、[固定样例说明](../../../docs/docx-proof/fixtures/README.md)、[逐次测量与解析结果](../../../docs/docx-proof/prototype/evidence/results.json) 和 [Word 渲染证据](../../../docs/docx-proof/render-evidence.json)。工单 18 将按该契约接入共享导入流程。
- 固定合成中文样例共 5 份，不含任何私有原件或真实数据：`preserved-basic.docx` 覆盖中文标题层级 1/2/2、段落、粗体/斜体/下划线/删除线、嵌套无序与有序列表、3×3 表格、两个外部链接、内嵌图片与图注；`degraded-layout.docx` 覆盖 `wp:anchor` 浮动图片与含 `mc:AlternateContent`（DrawingML Choice + VML Fallback）的文本框；`degraded-complex-table.docx` 覆盖 `gridSpan` 与 `vMerge`；`unsupported-content.docx` 覆盖 `w:ins`/`w:del`、`m:oMathPara` 与脚注引用；`corrupt-not-docx.docx` 为损坏文本文件。核对原始 OOXML 关系：基础样例 1 个 `wp:inline`、0 个 `wp:anchor`，图片与两个超链接分别指向 `rId4`、`rId5`、`rId6`；布局样例 0 个 `wp:inline`、2 个 `wp:anchor`、1 个 `mc:AlternateContent`、2 个 `w:txbxContent`，文本框原文在 XML 中出现 2 次（Choice 与 Fallback），选定适配层只取 Choice 并输出 1 次。
- 逐页渲染检查：本机无 LibreOffice，使用已安装的 Microsoft Word 16.0（Windows x64，COM `ExportAsFixedFormat` 导出 PDF）渲染 4 份可打开样例，再用 PyMuPDF 1.28.2 以 120 DPI 栅格化并逐页查看。每份样例均 1 页，中文标题、列表、格式、内嵌/浮动图片、图注、文本框、链接、合并表格、公式与脚注可见，无裁切、重叠或乱码；损坏文件不可打开，由解析测试判定 `CORRUPT_DOCX`。渲染限制（Word 16.0 与本机 Microsoft YaHei/Calibri 字体环境，未在 LibreOffice 或其他平台复核；Word 最终视图隐藏修订删除文字）与每页 PNG SHA-256、提取文字记录在 `render-evidence.json`；中间 PDF/PNG 仅在临时目录，未进入仓库。
- 候选实测（Node.js 24.15.0、Windows x64、Intel Core i7-14650HX，5 份样例、每方案 5 次独立进程）：选定 OOXML 适配层 65.51 ms / 68,808 KiB，`mammoth@1.13.1` + `turndown@7.2.5` + `turndown-plugin-gfm@1.0.2` + `htmlparser2@12.0.0` 为 166.36 ms / 84,044 KiB，`officeparser@8.9.1` 为 215.38 ms / 102,940 KiB（峰值 RSS 中位数）。三者基础样例均命中 24/24 个短语并提取相同的 360×110 598 B 内嵌图片字节；附件提取在本组样例中指内嵌图片，未含 OLE 嵌入文件。mammoth 表格 Markdown 单元格因 `<p>` 展开含多行空行，且浮动图片、文本框、复杂表格无降级诊断，修订与脚注无诊断；officeparser 输出带 frontmatter、锚点、HTML 表格、data URI、`$$` 公式与 `[^1]` 脚注，对降级/不支持内容零诊断，并触发 Node `EBADENGINE`。选定适配层对基础结构完整保留且无诊断；浮动图片报告 `FLOATING_IMAGE` 并提取原始字节，文本框报告 `TEXT_BOX` 并转为块引用，复杂表格报告 `COMPLEX_TABLE`、补全纵向合并值并按行降级；修订、公式、脚注与损坏文件分别报告 `UNSUPPORTED_REVISION`、`UNSUPPORTED_EQUATION`、`UNSUPPORTED_FOOTNOTE`、`CORRUPT_DOCX` 并阻断。
- 按 `code-review` 技能以工单 16 最终提交 `a659a0e` 为固定点并行执行规范与规格两路复审。已处理发现：同步 ADR 与验证报告中的实测耗时/RSS 并加入基础表格 Markdown 洁净度断言；修正 mammoth 表格 Markdown 与“阻断/降级守卫”严重程度描述；明确附件提取范围限内嵌图片并说明 OLE 未纳入样例；补充 `htmlparser2` 依赖记录；澄清 `w:ins` 插入文字保留在预览 Markdown 的语义；去除 README 意外前导空格；合并四个重复的 `emptyStructure` 定义。两路复审发现均在实现与文档中处理，修正后 `npm run proof:docx` 断言与文档一致。
- 验证：根目录 `npm ci` 安装 365 个包；`npm run verify` 通过 19 项内容测试、61 项导入测试、Astro 检查 0 错误/0 警告/0 提示、27 页构建、50 条搜索索引、45 条站内链接检查和 35 项 Playwright 浏览器测试。`npm run proof:docx` 通过全部契约断言并更新证据；`npm run proof:docx:fixtures` 连续生成两次，清单 SHA-256 与 5 份样例哈希一致。GitHub Actions 运行 [53261839965](https://github.com/Hanxcode/computer-science-roadmap/actions/runs/53261839965) 的 Verify 与 Deploy to GitHub Pages 均成功；发布站点在 360px 视口下首页、资源库、搜索与 MySQL 索引知识点均返回 200、标题正确且无横向溢出；本地选定适配层烟雾检查 5 份样例的 fidelity 与诊断码全部符合契约。
