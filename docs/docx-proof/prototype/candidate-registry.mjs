export const CANDIDATES = [
  {
    id: 'ooxml',
    package: 'fflate',
    packages: ['fflate', '@xmldom/xmldom'],
    module: 'ooxml.mjs',
    implementation: 'OOXML 结构适配层：fflate 解包，@xmldom/xmldom 读取 document、styles、numbering 与 relationships',
  },
  {
    id: 'mammoth',
    package: 'mammoth',
    packages: ['mammoth', 'turndown', 'turndown-plugin-gfm', 'htmlparser2'],
    module: 'mammoth.mjs',
    implementation: 'Mammoth Word→HTML 语义转换，显式映射下划线与图注，再用 htmlparser2 读取结构、Turndown GFM 转 Markdown',
    compatibilityNote: '使用 styleMap `u => u` 保留下划线，`p[style-name=\'caption\']` 映射图注样式。',
  },
  {
    id: 'officeparser',
    package: 'officeparser',
    packages: ['officeparser'],
    module: 'officeparser.mjs',
    implementation: 'OfficeParser AST 解析与内置 Markdown 生成器',
    compatibilityNote:
      'package 声明 engines 要求 Node >=24.22.1（或 22.23.4 / 26.12.1），本机 Node 24.15.0 安装与运行出现 EBADENGINE 警告但可执行。',
  },
];
