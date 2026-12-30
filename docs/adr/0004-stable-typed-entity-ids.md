# 使用与展示路径解耦的稳定实体 ID

状态：已接受

内容之间需要通过 ID 相互引用，标题和文件位置又会随维护持续变化。我们为学习路径、知识点、学习资源和附件使用带类型前缀的稳定 slug 作为实体 ID，例如 `path:java-backend` 和 `point:mysql-index`。实体 ID 与展示标题、文件路径和页面 URL 解耦。

## 影响

重命名标题或移动文件不会破坏引用。页面 URL 使用独立的短 slug。构建和导入流程都需要检查 ID 格式、重复 ID 和悬空引用。

可跨路径复用的知识点拥有独立于路径的规范 URL，例如 `/knowledge/mysql-index/`。学习路径按类型使用 `/careers/`、`/topics/`、`/fundamentals/`，阶段归属于路径。规范 URL 使用英文 kebab-case slug。
