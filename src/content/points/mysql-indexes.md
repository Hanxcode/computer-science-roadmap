---
id: "point:mysql-indexes"
slug: "mysql-indexes"
title: "MySQL 索引与查询优化"
summary: "理解 B+ 树索引、联合索引最左前缀与执行计划，定位并优化慢查询。"
difficulty: "进阶"
prerequisites:
  - "point:sql-basics"
related:
  - "point:mysql-transactions"
---

索引决定数据库能否快速定位数据。后端开发者需要读懂执行计划，结合业务访问模式设计索引，而不是盲目加索引。

## 核心概念

- **B+ 树索引**：主键索引存储整行，二级索引存储索引列和主键值。
- **联合索引**：遵循最左前缀原则，合理排列等值条件与范围条件列。
- **覆盖索引**：查询所需列都包含在索引中时，可以避免回表。
- **执行计划**：通过 `EXPLAIN` 关注访问类型、扫描行数、使用的索引和额外排序。

## 最小示例

```sql
CREATE INDEX idx_placements_path_module_order
ON placements (path_id, module_id, sort_order);

EXPLAIN SELECT point_id
FROM placements
WHERE path_id = 'path:java-backend'
  AND module_id = 'module:java-programming-basics'
ORDER BY sort_order;
```

## 学习建议

先确认慢查询真实存在，再分析选择性、回表和写入成本。索引会占用空间并影响写入性能，变更前用真实数据量验证收益。
