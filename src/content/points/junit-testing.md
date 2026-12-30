---
id: "point:junit-testing"
slug: "junit-testing"
title: "JUnit 单元测试"
summary: "使用 JUnit 5 编写快速、隔离、可读的单元测试，并通过测试替身验证业务规则。"
difficulty: "入门"
prerequisites:
  - "point:java-basics"
related:
  - "point:maven-gradle"
---

单元测试是重构和交付的信心来源。好的测试验证用户可见的行为和业务契约，而不是复制实现细节。

## 核心概念

- **测试结构**：准备数据、执行操作、断言结果，测试名称描述被验证的行为。
- **断言与参数化**：使用 `assertEquals`、`assertThrows` 和 `@ParameterizedTest` 覆盖边界值。
- **测试替身**：通过接口注入桩对象或使用 Mockito 隔离外部依赖。
- **隔离与确定性**：测试之间不共享可变状态，不依赖当前时间、随机数或网络。

## 最小示例

```java
@Test
void rejectsBlankTitle() {
    var request = new CreatePointRequest("  ", "java-basics");

    var error = assertThrows(ValidationException.class, () -> service.create(request));

    assertEquals("title", error.getField());
}
```

## 学习建议

优先为业务规则和已修复的缺陷补测试。集成测试关注数据库、HTTP 等真实边界，单元测试保持短小快速，并接入构建流程。
