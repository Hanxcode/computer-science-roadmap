---
id: "point:mysql-transactions"
slug: "mysql-transactions"
title: "事务与隔离级别"
summary: "理解 ACID、事务隔离级别、锁与死锁，保证并发写入下的数据一致性。"
difficulty: "进阶"
prerequisites:
  - "point:sql-basics"
---

当多个请求同时修改同一组数据时，事务用于保证操作要么全部生效，要么全部回滚。理解隔离级别有助于判断并发行为。

## 核心概念

- **ACID**：原子性、一致性、隔离性和持久性共同描述事务语义。
- **隔离级别**：读未提交、读已提交、可重复读和串行化，以及对应的脏读、不可重复读和幻读现象。
- **锁与 MVCC**：InnoDB 通过行锁和多版本并发控制兼顾并发与一致性。
- **死锁处理**：保持加锁顺序一致、缩短事务范围，并能识别和重试死锁错误。

## 最小示例

```sql
START TRANSACTION;
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
UPDATE accounts SET balance = balance + 100 WHERE id = 2;
COMMIT;
```

## 学习建议

事务应尽量短小，避免在事务中执行远程调用。为并发扣款、库存等场景编写集成测试，明确隔离级别下的预期行为。
