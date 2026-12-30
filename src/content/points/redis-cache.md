---
id: "point:redis-cache"
slug: "redis-cache"
title: "Redis 缓存设计"
summary: "理解缓存读写策略、过期与淘汰机制，处理缓存穿透、击穿和一致性问题。"
difficulty: "进阶"
prerequisites:
  - "point:spring-boot-rest"
---

Redis 常用于降低数据库压力、缓存热点数据和实现分布式协调。缓存引入了一致性和可用性权衡，需要结合业务场景设计。

## 核心概念

- **缓存模式**：Cache Aside 先更新数据库再删除缓存，读时回填并设置合理过期时间。
- **过期与淘汰**：理解 TTL、惰性删除、定期删除以及内存淘汰策略。
- **常见问题**：缓存穿透使用空值缓存或布隆过滤器，缓存击穿使用互斥重建或逻辑过期，雪崩通过错峰过期和降级应对。
- **数据一致性**：明确允许的短暂不一致窗口，避免把 Redis 当作唯一事实来源。

## 最小示例

```java
public PointView getPoint(String slug) {
    var cached = redis.opsForValue().get("point:" + slug);
    if (cached != null) return cached;

    var point = repository.findBySlug(slug).orElseThrow(NotFoundException::new);
    redis.opsForValue().set("point:" + slug, point, Duration.ofMinutes(10));
    return point;
}
```

## 学习建议

先确认热点查询和可接受的一致性，再引入缓存。为缓存键设计统一命名，并监控命中率和内存使用，继续学习消息队列与可观测性。
