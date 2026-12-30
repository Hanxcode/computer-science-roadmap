---
id: "point:sql-basics"
slug: "sql-basics"
title: "SQL 查询基础"
summary: "掌握 SELECT、JOIN、聚合与子查询，能够把业务问题转换为可读且正确的 SQL。"
difficulty: "入门"
prerequisites: []
---

关系型数据库是大多数后端系统的数据基础。SQL 既是查询语言，也是理解数据模型和访问路径的入口。

## 核心概念

- **基础查询**：使用 `SELECT`、`WHERE`、`ORDER BY`、`LIMIT` 筛选和排序数据。
- **连接**：理解 `INNER JOIN`、`LEFT JOIN` 的匹配语义和笛卡尔积风险。
- **聚合与分组**：使用 `GROUP BY`、`HAVING` 和聚合函数统计业务指标。
- **子查询与公共表表达式**：用 CTE 拆分复杂查询，提升可读性。

## 最小示例

```sql
SELECT m.title, COUNT(p.id) AS point_count
FROM modules m
LEFT JOIN placements p ON p.module_id = m.id
GROUP BY m.id, m.title
ORDER BY m.id;
```

## 学习建议

先在测试库中用 `EXPLAIN` 观察执行计划，再逐步学习索引和事务。写查询时明确结果列和排序，避免依赖未定义的行顺序。
