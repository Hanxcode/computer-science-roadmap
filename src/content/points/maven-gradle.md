---
id: "point:maven-gradle"
slug: "maven-gradle"
title: "Maven 与 Gradle 构建"
summary: "使用 Maven 或 Gradle 管理依赖、编译、打包和多环境配置，建立可重复的构建流程。"
difficulty: "入门"
prerequisites:
  - "point:java-basics"
related:
  - "point:spring-boot-rest"
---

构建工具把源码、依赖、测试和打包流程统一到可重复的命令中。无论团队选择 Maven 还是 Gradle，核心目标都是一致的可重复构建。

## 核心概念

- **项目坐标**：Maven 使用 `groupId`、`artifactId`、`version` 定位构件，Gradle 通过插件和配置声明依赖。
- **依赖管理**：理解直接依赖、传递依赖和依赖冲突解决。
- **标准生命周期**：编译、测试、打包、验证和发布阶段，CI 中执行同一条构建命令。
- **多模块工程**：拆分公共库、领域模块和应用入口，控制模块之间的依赖方向。

## 最小示例

```xml
<dependency>
  <groupId>org.springframework.boot</groupId>
  <artifactId>spring-boot-starter-web</artifactId>
</dependency>
```

## 学习建议

固定依赖版本并提交锁文件或版本目录，避免“本地能构建、CI 失败”。把测试和检查接入构建，继续学习持续集成与容器交付。
