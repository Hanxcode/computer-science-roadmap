# 选定 OOXML 结构适配层并限定 DOCX 支持契约

状态：已接受

## 决定

工单 17 选定 **`fflate@0.8.4` + `@xmldom/xmldom@0.9.12`** 作为 DOCX 解析的低层库，由共享导入核心中的有界 OOXML 结构适配层读取 `word/document.xml`、`styles.xml`、`numbering.xml`、`document.xml.rels` 与 `word/media/*`。两个库均为 MIT 许可、无传递依赖。工单 18 将把这两个运行时依赖和适配层接入共享导入计划与应用流程，把结构结果转换为 Markdown、附件和诊断。首版不引入整文档转换器作为生产依赖。

固定合成样例、候选对比、解析输出与逐次测量收录在 [验证报告](../docx-proof/README.md) 和 [实测数据](../docx-proof/prototype/evidence/results.json)。四个可打开样例由 Microsoft Word 16.0 渲染并逐页检查，渲染记录在 [render-evidence.json](../docx-proof/render-evidence.json)。

## 候选比较

三个候选均完整读出基础样例的全部 24 个中文短语，都能提取内嵌图片原始字节、两个链接、3×3 表格和基本文字格式；差异集中在降级与不支持结构的识别、Markdown 洁净度、依赖成本和可维护性。

| 维度 | OOXML 适配层（fflate + @xmldom/xmldom） | mammoth + turndown + turndown-plugin-gfm + htmlparser2 | officeparser |
| --- | --- | --- | --- |
| 版本与许可 | fflate 0.8.4 MIT，@xmldom/xmldom 0.9.12 MIT；各 0 直接依赖 | mammoth 1.13.1 BSD-2-Clause（8 直接依赖），turndown 7.2.5 MIT（1 直接依赖），turndown-plugin-gfm 1.0.2 MIT（0 直接依赖），htmlparser2 12.0.0 MIT（4 直接依赖） | officeparser 8.9.1 MIT（5 直接依赖：@xmldom/xmldom、fflate、file-type、pdfjs-dist、tesseract.js） |
| 基础样例 | 24/24 短语；标题 1/2/2；7 个列表项（含 1 个嵌套项）；3×3 表格；2 个链接；内嵌图片 360×110、598 B；粗体、斜体、下划线、删除线均有 | 同左，但下划线需显式 `styleMap: ["u => u"]`，图注需 `p[style-name='caption']` 映射才能消除无关警告；不配置时默认忽略下划线 | 同左，AST 包含格式、标题、列表、表格、链接和图片；格式集合额外混入标题与链接样式 |
| Markdown 输出 | 干净 GFM（含规范 3×3 表格）与 `__docx__/` 附件占位；嵌套列表 2 空格 | 标题、列表、链接与格式干净，图片用附件占位；嵌套列表 4 空格、斜体使用 `_`，但单元格内 `<p>` 展开为多行并夹杂空行，基础与复杂表格 GFM 输出不可靠 | 带 YAML frontmatter、标题 `{#锚点}`、`<div style>` 包裹、base64 data URI 图片、HTML 表格、`$$` 公式与 `[^1]` 脚注 |
| 浮动图片 `wp:anchor` | 提取 562 B、320×120 图片，记录 `kind=floating`，报告 `FLOATING_IMAGE` | 提取相同字节，但不区分浮动，无警告 | 提取相同字节，不区分浮动，无警告 |
| 文本框与回退内容 | `mc:AlternateContent` 只取 Choice（无 Choice 取 Fallback）；样例原始 XML 中文本出现 2 次（Choice + Fallback），输出 1 次；作为块引用并报告 `TEXT_BOX` | 取 Fallback，输出 1 次；展开为普通段落，无 `TEXT_BOX` 警告，不保留文本框结构 | 输出 1 次；AST 有 `drawing` 节点，但 Markdown 落为普通 HTML div，无警告 |
| 合并单元格复杂表格 | 识别 `gridSpan`、`vMerge` 与不规则列；补全纵向合并单元格文字，按行降级为列表，报告 `COMPLEX_TABLE` | 检测到 HTML `colspan`/`rowspan`，但无警告；经 Turndown 转 GFM 后单元格空行与多行换行更严重，合并结构丢失且 3 行不再对齐 | AST 保留 `colSpan`/`rowSpan`，无警告；Markdown 输出原始 HTML `<table>` |
| 修订、公式、脚注 | 分别报告 `UNSUPPORTED_REVISION`、`UNSUPPORTED_EQUATION`、`UNSUPPORTED_FOOTNOTE`，整份判定不支持；公式与脚注不进入 Markdown | 公式仅产生泛化的 `MAMMOTH_WARNING`；脚注转换为列表链接；修订无警告 | 无任何警告；公式转换为 `$$`，脚注转换为 `[^1]` 与 HTML div，修订只保留插入文字 |
| 损坏文件 | `CORRUPT_DOCX`，空正文，明确阻断 | 异常被包装为 `CORRUPT_DOCX` | 异常被包装为 `CORRUPT_DOCX` |
| 耗时中位数 | 65.51 ms | 166.36 ms | 215.38 ms |
| 峰值 RSS 中位数 | 68,808 KiB | 84,044 KiB | 102,940 KiB |

测量环境为 Node.js 24.15.0、Windows x64、Intel Core i7-14650HX。每种方案在独立 Node 进程中处理全部 5 份样例，重复 5 次；计时从动态加载解析库开始到全部文件解析、结构转换与哈希计算完成，内存取 `process.resourceUsage().maxRSS`。计时不包含进程启动和结果 JSON 序列化。officeparser 的 `engines` 要求 Node `>=24.22.1`（或 22.23.4 / 26.12.1），本机 Node 24.15.0 安装和运行时出现 `EBADENGINE` 警告但可执行。

附件提取在本组样例中指内嵌图片：三个候选都提取出同样的 360×110、598 B 与 320×120、562 B PNG 原始字节，并核对 SHA-256。固定样例不包含 OLE 嵌入文件；OLE 对象在选定适配层中属于明确不支持范围，未在本样例验证。

选择 OOXML 适配层的理由不是速度单项，而是它是三个候选中唯一能在固定样例上把“完整保留 / 带警告降级 / 明确不支持”落实为结构化诊断的方案，同时依赖最小、Markdown 输出最接近网站知识点正文契约。mammoth 在标题、列表、链接和基本格式上转换质量足够，但表格 Markdown 输出在基础与复杂样例中均出现单元格空行/多行断裂，并会静默抹平浮动图片、文本框和复杂表格差异，且修订与脚注无诊断；officeparser 结构 AST 丰富，但输出混入 frontmatter、锚点、HTML 表格、data URI、LaTeX 与脚注语法，且对降级和不支持内容全部报告为可接受，无法用于阻断导入。

## 支持契约

### 完整保留

当 DOCX 结构由以下原生元素表达且位于受支持范围内时，转换结果标记为完整保留，不产生诊断。

- **中文标题层级**：原生 `Heading 1`–`Heading 6` 段落样式保留层级与文字。固定样例验证 3 个标题，层级为 1、2、2。
- **段落**：正文段落按文档顺序保留文字。
- **列表**：依据段落 `numPr`（或样式继承的编号）与 `numbering.xml` 保留无序、有序列表及其嵌套层级。固定样例验证 4 个无序项（含 1 个二级嵌套项）和 3 个十进制有序项，输出 `-` 与 `1.` Markdown 列表。
- **简单表格**：列数一致、无合并单元格且无嵌套表格的表格转换为 GFM Markdown 表格，首行作为表头。固定样例验证 3×3 表格逐格一致。
- **内嵌图片**：`wp:inline` 图片通过 `a:blip` 的 `r:embed` 解析关系并提取原始字节，保留替代文字，写入 `__docx__/<原文件名>` 占位。固定样例验证 360×110、598 B PNG，SHA-256 为 `5031c2db…200445`。
- **图注**：相邻图注段落保留文字与阅读顺序（样例使用 `Caption` 样式）；不自动合并进图片替代文字。
- **超链接**：外部 `w:hyperlink` 按 `r:id` 解析关系，保留链接文字与 URI。固定样例验证同一段落内两个不同地址的链接。
- **基本文字格式**：直接运行属性中的粗体、斜体、下划线和删除线转换为 `**`、`*`、`<u>` 和 `~~`。固定样例验证四处格式逐项正确。

提取出的图片与其他附件默认保持非公开，只有导入计划中明确批准的附件才进入公开附件目录，遵循 [ADR-0003](0003-original-file-visibility.md)。导入计划与确认沿用 [ADR-0005](0005-import-plan-and-confirmed-write.md)。

### 带警告降级

- **浮动图片 `wp:anchor`**：提取图片原始字节并按锚点段落顺序输出为正文图片，保留替代文字与相邻图注，报告 `FLOATING_IMAGE` 并定位到段落；浮动位置、环绕方式和尺寸锚定丢失。固定样例验证提取 320×120、562 B PNG。
- **文本框**：处理 `wps:txbx` / `w:txbxContent` 与 `mc:AlternateContent`。每个 `AlternateContent` 只处理 Choice 分支，缺省才处理 Fallback，避免 Word 的 DrawingML 与 VML 双份内容重复导出。文本框文字按引用段落位置转换为 Markdown 块引用并报告 `TEXT_BOX`；文本框边框、填充、位置与尺寸丢失。固定样例原始 XML 中文本出现 2 次，输出正文与 Markdown 各出现 1 次。
- **复杂表格**：存在 `gridSpan`、`vMerge`、嵌套表格、不规则列数或行宽不一致时报告 `COMPLEX_TABLE` 并定位到表格；保留全部单元格文字，纵向合并续行补全合并起始值，按行降级为 Markdown 列表。固定样例验证跨两列的表头、纵向合并两行和 3 行全部 7 个值。

### 明确不支持

以下内容产生阻断性诊断，导入计划不得确认应用；为便于排查，同级正文仍可转换在预览中供检查。预览中修订插入文字保留、修订删除文字排除；公式与脚注正文不进入 Markdown。整份计划仍判定为不支持并阻断。

- **修订记录**：`w:ins`、`w:del`（以及移动修订）逐元素报告 `UNSUPPORTED_REVISION`。插入文字留在预览 Markdown 与正文中，删除文字不进入正文。固定样例验证 2 条 `UNSUPPORTED_REVISION`。
- **公式**：`m:oMath` / `m:oMathPara` 报告 `UNSUPPORTED_EQUATION`，公式内容不转换为 Markdown。固定样例验证 `E=mc²` 未出现在 Markdown 中。
- **脚注与尾注**：`w:footnoteReference` / `w:endnoteReference` 报告 `UNSUPPORTED_FOOTNOTE`，脚注正文不转换。固定样例验证脚注文字未出现在输出中。
- **损坏或非 DOCX 文件**：无法作为 ZIP 打开、缺少 `word/document.xml` 或 XML 解析失败报告 `CORRUPT_DOCX`，输出空正文并阻断。固定样例验证损坏文本文件。

### 已知限制与未纳入样例的实现保护

- 只保留直接运行属性中的粗体、斜体、下划线和删除线；字体、字号、颜色、高亮、对齐和字符样式等视觉排版不转换为 Markdown，也不逐项警告。
- 列表仅验证符号无序与十进制有序；其他编号格式会按十进制序号转为有序列表，不保留字母/罗马数字标签，且未在固定样例中验证。
- `Title` 等非 `Heading N` 样式作为普通段落保留，不自动推断标题层级。
- 页眉页脚、分节、分栏、域代码（如 HYPERLINK 域、页码）、批注正文、脚注/尾注正文、内容控件、嵌套表格细节、数字签名与宏均未纳入固定样例验证，也不属于首版转换范围。
- 适配层对未纳入固定样例的内容保留了诊断守卫：`w:object` → `UNSUPPORTED_OBJECT`（阻断）、批注引用 → `UNSUPPORTED_COMMENT`（阻断）、非图片图形帧与 VML 图片 → `UNSUPPORTED_GRAPHIC`（阻断）；无法解析的图片关系 → `IMAGE_MISSING`（降级警告）、无法解析的超链接关系 → `LINK_UNCERTAIN`（降级警告）。这些守卫尚需在工单 18 补充测试，未作为本契约的样例验证结论。
- 内部锚点超链接当前按 `#anchor` 保留，未在固定样例中验证。

## 验证与维护

- `npm run proof:docx:fixtures` 用固定时间戳 2027-01-01、确定性 OOXML 和纯 Node PNG 生成 5 份合成中文样例与 [manifest.json](../docx-proof/fixtures/manifest.json)。本次环境重复生成两次，文件哈希逐字节一致。
- `npm run proof:docx` 在隔离原型目录按锁文件安装依赖，运行三个候选各 5 次并断言上述契约，更新 [results.json](../docx-proof/prototype/evidence/results.json)。根项目 `npm ci` 与 `npm run verify` 不依赖原型依赖。
- 四个可打开样例由 Microsoft Word 16.0（Windows x64 COM 导出 PDF）逐页渲染，再用 PyMuPDF 1.28.2 以 120 DPI 栅格化检查；每份样例均为 1 页，中文标题、层次、列表、表格、合并单元格、内嵌/浮动图片、文本框、链接、公式与脚注均可见且无裁切、重叠或乱码。损坏样例不可打开，不参与渲染。渲染记录与限制见 [render-evidence.json](../docx-proof/render-evidence.json)。Word 版本、字体（Microsoft YaHei、Calibri）或平台变化时，分页与像素指纹可能变化；该渲染不等同于在 LibreOffice 或其他平台上的版式验证。
- 工单 18 接入共享导入流程后，固定样例的端到端测试必须覆盖完整保留、带警告降级、不支持阻断、损坏阻断、附件默认非公开和公开审批，并通过网站内容完整性校验与生产构建。解析规则或样例变化后，重新运行 `npm run proof:docx`、渲染检查与导入端到端测试。
