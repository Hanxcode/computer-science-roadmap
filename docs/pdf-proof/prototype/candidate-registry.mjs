export const CANDIDATES = [
  {
    id: 'pdfjs',
    package: 'pdfjs-dist',
    module: 'pdfjs.mjs',
    implementation: 'Mozilla PDF.js low-level API：文本几何、注释、图片 XObject 与嵌入附件',
  },
  {
    id: 'pdf-parse',
    package: 'pdf-parse',
    module: 'pdf-parse.mjs',
    implementation: '高层文本、表格、图片与链接 API；内部固定依赖 pdfjs-dist@5.4.296',
    compatibilityNote: '与顶层 pdfjs-dist@6.5.438 在同一进程加载会出现 API 与 Worker 版本冲突，因此独立进程测量。',
  },
  {
    id: 'pdf2md',
    package: '@opendocsg/pdf2md',
    module: 'pdf2md.mjs',
    implementation: '基于 unpdf 的 Markdown 转换器；提供 documentParsed 底层文档回调',
  },
];
