# 以 Content Collections 作为权威内容入口

状态：已接受

Markdown、MDX、JSON 和 YAML 都可以承载内容，但同一实体不能同时由多个目录或文件维护。我们将 Astro Content Collections 作为唯一的内容访问和校验入口。每个实体只有一个权威文件，叙述正文默认使用 Markdown，只有需要交互组件时才使用 MDX，结构化字段使用 JSON 或 YAML，汇总数据和反向索引在构建时生成。

## 影响

`src/data` 不再保存业务内容的第二份副本。跨实体的 ID 唯一性、引用完整性和关系约束需要由独立的完整性检查验证。未来的导入器默认生成 Markdown，避免自动生成可执行 MDX。
