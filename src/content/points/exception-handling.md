---
id: "point:exception-handling"
slug: "exception-handling"
title: "异常处理"
summary: "区分受检异常与运行时异常，使用 try/catch/finally 和自定义异常写出可诊断的代码。"
difficulty: "入门"
prerequisites:
  - "point:java-basics"
---

异常机制让程序在出错时保留上下文并沿调用栈传播问题。后端服务需要把异常转换为清晰的日志、指标和接口错误响应。

## 核心概念

- **Throwable 体系**：`Error` 通常表示不可恢复的 JVM 问题，`Exception` 表示程序可处理的异常。
- **受检异常与运行时异常**：受检异常必须捕获或声明抛出，运行时异常多用于参数和状态错误。
- **try/catch/finally**：理解执行顺序以及 try-with-resources 自动关闭资源的机制。
- **自定义异常**：用有业务含义的异常类型携带错误码和上下文，避免吞掉异常。

## 最小示例

```java
try (var reader = Files.newBufferedReader(path)) {
    return reader.readLine();
} catch (IOException error) {
    throw new IllegalStateException("读取配置失败", error);
}
```

## 学习建议

不要用空 catch 块掩盖问题。为异常补充可定位的信息，并在接口边界统一处理，后续可在 Spring 的统一异常处理中继续实践。
