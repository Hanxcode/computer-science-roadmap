---
id: "point:java-concurrency"
slug: "java-concurrency"
title: "Java 并发与线程池"
summary: "理解线程生命周期、共享状态与线程池配置，写出安全且可观测的并发代码。"
difficulty: "进阶"
prerequisites:
  - "point:oop-design"
  - "point:collections-generics"
related:
  - "point:redis-cache"
---

后端服务需要同时处理大量请求。并发编程的核心不是“多开线程”，而是正确管理共享状态、任务队列和资源上限。

## 核心概念

- **线程与任务**：区分 `Thread`、`Runnable`、`Callable` 与 `Future`。
- **线程安全**：理解原子性、可见性和有序性，掌握 `synchronized`、`volatile` 与原子类。
- **线程池**：配置核心线程数、最大线程数、队列和拒绝策略，避免无界队列和线程泄漏。
- **并发工具**：使用 `CountDownLatch`、`CompletableFuture` 和并发集合协调任务。

## 最小示例

```java
ExecutorService pool = Executors.newFixedThreadPool(8);
try {
    Future<String> result = pool.submit(() -> loadProfile(userId));
    return result.get(2, TimeUnit.SECONDS);
} finally {
    pool.shutdown();
}
```

## 学习建议

先保证单线程逻辑正确，再评估哪些任务适合并行。为线程池命名并监控队列长度和任务耗时，避免在高并发下出现级联故障。
