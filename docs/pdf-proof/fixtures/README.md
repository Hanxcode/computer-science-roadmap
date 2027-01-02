# 合成中文 PDF 样例

本目录只包含 Ticket 15 的固定合成样例，不包含真实用户文档、私有原件或其他个人数据。

- `preserved-basic.pdf`：中文标题、段落、列表、简单表格、图片、超链接与嵌入文本附件。
- `degraded-columns.pdf`：内容流中逐行交错的双栏中文页面。
- `degraded-complex-table.pdf`：包含跨列合并表头的复杂表格。
- `scan-only.pdf`：由合成中文页面栅格化得到的纯图片 PDF，没有文本层。
- `mixed-scan.pdf` 的第一页含可提取文字，第二页复用相同扫描位图。
- `layout-and-links.pdf` 同页包括三栏正文、两列网格表格及两个同名异址链接。

所有文件由 `../prototype/generate-fixtures.mjs` 生成，使用 `@expo-google-fonts/noto-sans-sc@0.4.4` 提供的 Noto Sans SC Regular 静态 TrueType 字体子集（SIL Open Font License 1.1）。文档日期、标题、附件与图形均为合成值。`manifest.json` 记录固定字节数与 SHA-256。

在仓库根目录重新生成样例并核对清单与页面渲染结果。

```sh
npm run proof:pdf:fixtures
npm run proof:pdf
```
