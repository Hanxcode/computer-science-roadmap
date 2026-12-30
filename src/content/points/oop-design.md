---
id: "point:oop-design"
slug: "oop-design"
title: "面向对象与接口设计"
summary: "通过封装、继承、多态和接口设计划分职责，写出易扩展、可测试的业务代码。"
difficulty: "入门"
prerequisites:
  - "point:java-basics"
---

面向对象不是语法练习，而是控制复杂度的工具。合理的对象边界能让业务规则集中、依赖清晰，也更容易替换实现。

## 核心概念

- **封装**：把状态和操作状态的方法放在一起，只暴露必要的接口。
- **继承与组合**：优先使用组合复用行为，继承只用于真正的“是一个”关系。
- **多态**：面向接口编程，让调用方依赖抽象而不是具体实现。
- **接口与依赖方向**：高层业务模块不应直接依赖低层细节，依赖应由调用方注入。

## 最小示例

```java
public interface PasswordHasher {
    String hash(String raw);
}

public final class AccountService {
    private final PasswordHasher hasher;

    public AccountService(PasswordHasher hasher) {
        this.hasher = hasher;
    }
}
```

## 学习建议

写代码时经常问“这个职责属于谁”。保持类和方法短小，为关键业务规则编写单元测试，再逐步理解 Spring 中的依赖注入。
