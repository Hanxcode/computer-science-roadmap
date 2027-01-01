# computer-science-roadmap

面向中文学习者的计算机学习路径与资源导航平台。

当前仓库包含公开站点、统一学习路径模型、Java 后端样板学习路径、可复用知识点、学习资源浏览、构建期静态全站搜索和本地文档导入工具。

## 本地开发

```sh
npm install
npm run dev
```

全站搜索依赖 `npm run build` 在构建期生成的 Pagefind 索引。本地体验生产搜索时运行 `npm run build` 后执行 `npm run preview`。

## 本地导入预览

使用 Node.js 24，在项目根目录运行以下命令。预览只读取原件和内容集合，将完整计划以 JSON 输出到终端。

```sh
npm run --silent import -- preview "../笔记/事务隔离.md" --id point:tx --slug transaction-isolation
```

Markdown 使用 UTF-8，相对图片和链接从原文件目录及其子目录解析。TXT 支持 UTF-8、带 BOM 的 UTF-16 LE/BE 和 GB18030。可用 `--title`、`--summary`、`--difficulty` 调整草稿，`--workspace` 指定目标项目。退出码 `0` 表示就绪，`1` 表示有警告，`2` 表示阻断或参数错误。诊断列出文件名和可定位的原文行号。

## 验证

```sh
npm run verify
```

该命令依次执行内容完整性测试、导入测试、Astro 类型检查、生产构建、构建后站内链接检查和 Chromium 浏览器烟雾测试。

## 部署

推送到 `main` 后，GitHub Actions 会验证并发布站点到：

https://hanxcode.github.io/computer-science-roadmap/
