---
id: "point:message-queue"
slug: "message-queue"
title: "消息队列与异步处理"
summary: "使用消息队列解耦耗时任务和跨服务通知，正确处理重试、幂等与消息积压。"
difficulty: "进阶"
prerequisites:
  - "point:spring-boot-rest"
related:
  - "point:redis-cache"
---

有些工作不需要在请求线程中同步完成，例如发送通知、生成报表或同步搜索索引。消息队列把生产者和消费者解耦，同时带来新的可靠性问题。

## 核心概念

- **异步解耦**：生产者发布事件，消费者按自身节奏处理，降低接口响应时间并隔离故障。
- **可靠投递**：理解确认机制、持久化、重试和死信队列，避免消息丢失或无限重试。
- **幂等消费**：使用业务唯一键或去重表保证重复消息不会产生重复副作用。
- **顺序与积压**：明确分区键和顺序要求，监控消费延迟与积压量。

## 最小示例

```java
@RabbitListener(queues = "point.imported")
public void handle(PointImportedEvent event) {
    if (processedEvents.exists(event.id())) return;
    searchIndexer.index(event.pointId());
    processedEvents.record(event.id());
}
```

## 学习建议

先设计清楚事件契约和失败处理策略，再选择消息中间件。消费者必须能够安全重试，并用日志和指标追踪每条消息的处理结果。
