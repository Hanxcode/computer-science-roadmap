---
id: "point:observability"
slug: "observability"
title: "日志、指标与链路追踪"
summary: "通过结构化日志、指标和分布式链路追踪理解生产系统状态，快速定位线上问题。"
difficulty: "高级"
prerequisites:
  - "point:spring-boot-rest"
  - "point:docker-ci-cd"
---

生产环境无法靠调试器排障。可观测性让团队通过日志、指标和链路追踪回答“系统是否健康”和“这次请求慢在哪里”。

## 核心概念

- **结构化日志**：输出 JSON 字段并带上请求 ID、用户 ID 和业务键，避免在日志中记录敏感信息。
- **指标**：使用计数器、仪表和直方图记录请求量、错误率和延迟分布。
- **链路追踪**：在服务间传播 trace ID 和 span，定位跨服务调用中的耗时瓶颈。
- **告警与运行手册**：基于症状设置告警，并记录排查步骤和降级方案。

## 最小示例

```java
log.info("knowledge_point_loaded pointId={} durationMs={}", pointId, elapsedMs);
meterRegistry.timer("point.load", "difficulty", point.difficulty())
    .record(elapsedMs, TimeUnit.MILLISECONDS);
```

## 学习建议

从关键业务路径开始埋点，保证日志、指标和追踪共享可关联的请求标识。定期复盘告警和故障演练，逐步完善服务等级目标。
