# computer-science-roadmap

面向中文学习者的计算机学习路径与资源导航平台。

当前仓库包含公开站点、统一学习路径模型、Java 后端样板学习路径、可复用知识点、学习资源浏览和构建期静态全站搜索。文档导入工具将按 `.scratch/computer-science-roadmap/issues/` 中的任务逐步实现。

## 本地开发

```sh
npm install
npm run dev
```

全站搜索依赖 `npm run build` 在构建期生成的 Pagefind 索引。本地体验生产搜索时运行 `npm run build` 后执行 `npm run preview`。

## 验证

```sh
npm run verify
```

该命令依次执行内容完整性测试、Astro 类型检查、生产构建、构建后站内链接检查和 Chromium 浏览器烟雾测试。

## 部署

推送到 `main` 后，GitHub Actions 会验证并发布站点到：

https://hanxcode.github.io/computer-science-roadmap/
