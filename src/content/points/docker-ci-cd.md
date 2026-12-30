---
id: "point:docker-ci-cd"
slug: "docker-ci-cd"
title: "Docker 与持续交付"
summary: "容器化 Java 服务并接入 CI/CD，让构建、测试、镜像发布和部署可以重复执行。"
difficulty: "进阶"
prerequisites:
  - "point:maven-gradle"
  - "point:junit-testing"
---

持续交付把代码变更自动转化为经过验证的构建产物和部署。容器提供一致的运行环境，CI/CD 负责把验证和发布串联起来。

## 核心概念

- **容器镜像**：通过多阶段 Dockerfile 分离构建环境和运行环境，使用精简基础镜像。
- **配置与密钥**：镜像只包含不可变产物，环境差异通过环境变量和外部配置注入。
- **流水线阶段**：依赖安装、静态检查、测试、构建镜像、推送与部署，任一阶段失败即停止。
- **可回滚发布**：为镜像打不可变版本标签，并验证健康检查后再切换流量。

## 最小示例

```dockerfile
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -q -DskipTests package

FROM eclipse-temurin:21-jre
COPY --from=build /app/target/app.jar /app.jar
ENTRYPOINT ["java", "-jar", "/app.jar"]
```

## 学习建议

在本地用与 CI 相同的命令验证构建。为部署增加健康检查和日志输出，部署后再结合监控与可观测性手段确认服务状态。
