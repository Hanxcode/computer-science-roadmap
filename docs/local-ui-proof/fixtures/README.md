# 本地界面原型合成样例

本目录只包含工单 20 的一次性原型样例，不包含真实用户文档、私有原件或其他个人数据。所有文字、图片、冲突与阻断样例均为合成值。

`selection/` 是原型中通过真实文件夹选择上传的一组输入：

- `markdown-demo.md` + `diagram.png`：合成 Markdown 与同目录相对图片附件，用于验证默认非公开和逐项批准后重新预览。
- `text-demo.txt`：合成中文纯文本。
- `pdf-demo.pdf`：与 [`docs/pdf-proof/fixtures/preserved-basic.pdf`](../../pdf-proof/fixtures/preserved-basic.pdf) 字节一致的合成中文文本型 PDF（含内嵌图片与文本附件）。
- `docx-demo.docx`：与 [`docs/docx-proof/fixtures/preserved-basic.docx`](../../docx-proof/fixtures/preserved-basic.docx) 字节一致的合成中文 DOCX（含内嵌图片）。
- `conflict-demo.md`：与隔离临时工作区预置的 `point:conflict-demo` / `conflict-demo` 目标冲突的合成 Markdown。
- `blocked-docx.docx`：与 [`docs/docx-proof/fixtures/unsupported-content.docx`](../../docx-proof/fixtures/unsupported-content.docx) 字节一致的合成 DOCX，含修订、公式与脚注阻断诊断。

`manifest.json` 记录每个文件的字节数、SHA-256、角色与来源。运行 `npm run proof:local-ui:fixtures` 可重新生成，连续生成两次哈希一致。
