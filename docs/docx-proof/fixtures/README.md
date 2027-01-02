# 合成中文 DOCX 样例

本目录只包含工单 17 的固定合成样例，不包含真实用户文档、私有原件或其他个人数据。所有文字、图片、链接、作者与时间均为合成值。

- `preserved-basic.docx`：原生中文标题层级（Heading 1、Heading 2）、普通段落、粗体/斜体/下划线/删除线、两级嵌套无序列表、十进制有序列表、`wp:inline` 内嵌图片与 Caption 图注、同一段落内两个外部超链接、3×3 简单表格。
- `degraded-layout.docx`：`wp:anchor` 浮动图片与 Caption 图注；文本框使用 `mc:AlternateContent`，Choice 分支为 DrawingML `wps:txbx`，Fallback 分支为 VML `v:textbox`，两份分支包含相同文本，用于验证解析器只取一个分支而不重复输出。
- `degraded-complex-table.docx`：含跨两列 `w:gridSpan` 表头与两行 `w:vMerge` 纵向合并单元格的复杂表格。
- `unsupported-content.docx`：含 `w:ins`、`w:del` 修订记录、`m:oMathPara` 公式与 `w:footnoteReference` 脚注引用及 `word/footnotes.xml`。
- `corrupt-not-docx.docx`：UTF-8 中文文本，不是 ZIP/DOCX，用于验证损坏文件阻断；该文件不可打开，不参与 Word 渲染。

`manifest.json` 记录每份样例的 id、文件名、特性列表、是否可打开、固定字节数与 SHA-256。样例由 `../prototype/generate-fixtures.mjs` 使用 `fflate` 直接写出确定性 OOXML 压缩包：ZIP 时间戳、文档属性时间与条目顺序固定；两张示意图由 Node `zlib` 生成确定性 PNG（数组/链表示意图 360×110 598 B，排序柱状图 320×120 562 B）；文档样式指定 Microsoft YaHei 与 Calibri 字体，不嵌入字体文件。

在仓库根目录重新生成样例并运行验证：

```sh
npm run proof:docx:fixtures
npm run proof:docx
```

本次环境连续生成两次，5 份文件与清单哈希逐字节一致。样本文档在 Microsoft Word 16.0 中打开并渲染为单页 PDF，逐页检查结果见 [render-evidence.json](../render-evidence.json)。若修改生成器、Word 渲染器、字体或平台，需重新核对字节哈希、Word 渲染页与 [ADR-0008](../../adr/0008-docx-parsing-contract.md) 中的支持契约。
