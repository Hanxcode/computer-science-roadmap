---
id: "point:mybatis-jpa"
slug: "mybatis-jpa"
title: "MyBatis 与 JPA 数据访问"
summary: "比较 MyBatis 与 Spring Data JPA 的映射方式，使用仓储或 Mapper 完成可靠的数据持久化。"
difficulty: "进阶"
prerequisites:
  - "point:sql-basics"
  - "point:mysql-transactions"
---

Java 持久化框架负责把对象和关系表之间做映射。MyBatis 更贴近显式 SQL，JPA 更强调实体和仓储抽象，两者可以按场景选择。

## 核心概念

- **MyBatis**：通过 Mapper 接口和 XML/注解 SQL 控制查询语句，适合复杂查询和精细优化。
- **JPA 与 Hibernate**：用实体类和 `EntityManager` 管理持久化状态，理解一级缓存与懒加载。
- **Spring Data 仓储**：通过接口方法名或 `@Query` 派生查询，减少样板代码。
- **事务边界**：数据访问方法应配合事务管理，避免在视图层触发额外查询。

## 最小示例

```java
public interface KnowledgePointRepository extends JpaRepository<KnowledgePointEntity, Long> {
    Optional<KnowledgePointEntity> findBySlug(String slug);
}
```

## 学习建议

避免在循环中逐条查询导致 N+1 问题，复杂查询优先写清 SQL 并用测试验证结果。始终把事务边界放在服务层。
