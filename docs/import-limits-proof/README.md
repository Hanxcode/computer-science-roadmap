# 导入限制实测报告

工单 21 用真实 Markdown、TXT、PDF 和 DOCX 解析流程测量单文件与批次耗时、峰值内存、工作区和附件实际体积，并结合 GitHub 官方约束确定导入限制。决定与完整选值理由见 [ADR-0010](../adr/0010-import-file-batch-and-attachment-limits.md)。

## 复现

在项目根目录运行：

```sh
npm run proof:import-limits
```

脚本 `scripts/measure-import-limits.ts` 只在操作系统临时目录生成确定性的合成样例（Markdown、TXT、PDF、DOCX，包含已批准附件和工作区应用），每个测量项在独立 Node 子进程中执行 `previewImport`、`applyImport` 或 `previewImportBatch`，结束后删除临时目录。仓库内只更新 [`results.json`](results.json)，不保存大样例。

当前环境记录在 `results.json` 的 `environment` 字段：Node.js v24.15.0、Windows 10.0.26300 x64、Intel Core i7-14650HX、16,547,704 KiB 内存。单项重复 3 次取中位数；仅阅读器 2 MiB Markdown 压力项重复 1 次。完整逐次结果、源文件字节、工作区文件清单和 GitHub 约束来源一并保存在 `results.json`。

## 限制

| 限制 | 值 | 依据摘要 |
| --- | --- | --- |
| 单个原始文件与单个附件 | 1 MiB | 对齐 GitHub 推荐单对象 1 MB；1 MiB Markdown 完整流程中位数 17,273 ms、峰值 RSS 1,060,256 KiB，已接近本地可接受上限 |
| 单次批量文件数 | 10 | 覆盖 7 文件界面流程；顺序预览 10 文件混合批次 7,726 ms、峰值 RSS 1,033,428 KiB；超数量在解析前拒绝 |
| 仓库附件与留存原件总量 | 64 MiB | GitHub Pages 与仓库建议均为 1 GB 量级，64 MiB 约为 6.25%，为站点与 Git 历史留余量；包含 `public/attachments/`（含 `originals/` 子目录）与 `originals/` 的实际文件字节，不含元数据 JSON |
| DOCX 解压后全部条目（含 XML 与嵌入媒体）总量 | 4 MiB | 4 MiB 级别 XML 实测解析 815 ms、峰值 RSS 511,832 KiB；超限在解压与 XML DOM 解析前拒绝，避免压缩率高的 DOCX 膨胀 |

## 实测摘要

| 样例 | 状态 | 耗时中位数 | 峰值 RSS 中位数 |
| --- | --- | --- | --- |
| Markdown 1 MiB + 256 KiB 已批准附件 | ready | 17,273 ms | 1,060,256 KiB |
| TXT 1 MiB | ready | 32 ms | 123,796 KiB |
| 文本 PDF ≈1 MiB + 347 KiB 嵌入附件 | ready | 3,107 ms | 508,132 KiB |
| DOCX ≈1.01 MiB（含 1,011,650 B PNG） | ready | 76 ms | 145,396 KiB |
| DOCX 解压后接近 4 MiB 全部条目 | ready | 815 ms | 511,832 KiB |
| 10 文件混合批次 | warning（附件默认非公开） | 7,726 ms | 1,033,428 KiB |
| 固定中文 PDF/DOCX 样例（6 份） | 2 ready / 4 warning（按预期降级） | 33–175 ms | 116,476–148,064 KiB |
| 四种格式超过单文件上限 1 字节 | blocked `SOURCE_TOO_LARGE` | 9–11 ms | 114,956–115,408 KiB |
| DOCX 解压后超过 4 MiB | blocked `DOCX_EXPANDED_TOO_LARGE` | 11 ms | 115,404 KiB |
| 11 文件批次 | 拒绝 `BATCH_TOO_LARGE` | <1 ms | 114,152 KiB |
| 仅阅读器解析 2 MiB Markdown | 压力项 | 5,513 ms | 914,132 KiB |

工作区与附件实际体积（中位数）：Markdown 工作区 1,311,194 B、附件 262,144 B；TXT 工作区 1,048,976 B；PDF 工作区 829,286 B、附件 347,358 B；DOCX 工作区 1,012,574 B、附件 1,011,650 B；DOCX 解压边界工作区 3,275,311 B。逐文件清单见 `results.json`。

## GitHub 约束

检索日期 2027-01-02：

- <https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github>：超过 50 MiB 警告、超过 100 MiB 阻止；浏览器上传 25 MiB；仓库建议小于 1 GB、强烈建议小于 5 GB。
- <https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits>：单对象建议上限 1 MB、强制执行 100 MB；磁盘大小建议 10 GB；推送强制执行 2 GB。
- <https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits>：源仓库建议 1 GB；发布站点不得大于 1 GB；部署超时 10 分钟。

测量除接近上限的大型合成样例外，还通过共享导入核心解析并应用仓库固定的中文 PDF/DOCX 样例（保留基础结构、多栏、复杂表格、浮动图片与文本框），以复核已验证支持契约中的复杂排版在限制执行下保持稳定；逐项结果在 `results.json` 的 `fixture-*` 用例中。

## 边界测试

`tests/import-limits.test.ts` 覆盖：刚好等于上限和超过上限的源文件、单个附件、DOCX 解压预算、批次数量和附件总量；源文件与批次数量在解析前拒绝；已批准附件的共享去重、跳过条目、已有附件、原件计入；应用前工作区锁内复核；失败无部分写入；超限批次条目跳过其余仍可应用；旧计划结构与兼容应用、超限旧计划在应用前拒绝；以及 CLI 退出码和诊断定位。
