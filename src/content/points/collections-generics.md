---
id: "point:collections-generics"
slug: "collections-generics"
title: "集合与泛型"
summary: "使用 List、Map、Set 等集合组织数据，并用泛型约束类型、提升代码可读性。"
difficulty: "入门"
prerequisites:
  - "point:java-basics"
related:
  - "point:exception-handling"
---

后端业务大量围绕数据集合展开：查询结果、请求参数、缓存条目和去重集合都需要合适的容器。

## 核心概念

- **集合接口**：`List` 保持顺序，`Set` 保证唯一性，`Map` 建立键值映射。
- **实现取舍**：`ArrayList` 适合随机访问，`LinkedList` 适合频繁头尾操作，`HashMap` 提供平均常数时间查找。
- **泛型**：用类型参数在编译期约束元素类型，理解类型擦除带来的限制。
- **遍历与不可变集合**：优先使用增强 for 或流式 API，对外返回 `List.copyOf` 等不可变视图。

## 最小示例

```java
Map<String, List<String>> modulesByStage = new HashMap<>();
modulesByStage.computeIfAbsent("foundations", key -> new ArrayList<>()).add("java-basics");
```

## 学习建议

记住常用集合的复杂度与线程安全性，拒绝在遍历时直接修改集合。并发场景需要进一步了解 `java.util.concurrent` 中的并发容器。
