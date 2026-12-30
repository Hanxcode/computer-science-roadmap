---
id: "point:java-basics"
slug: "java-basics"
title: "Java 语言基础"
summary: "理解 Java 程序运行机制与基础语法，掌握变量、控制流、方法与常用类库。"
difficulty: "入门"
prerequisites: []
related:
  - "point:sql-basics"
---

Java 是面向对象的后端开发主力语言。学习 Java 后端，先要理解代码如何被编译为字节码并运行在 Java 虚拟机（JVM）之上。

## 核心概念

- **JVM 与字节码**：源码经 `javac` 编译为 `.class` 字节码，由 JVM 负责加载、验证和执行。
- **基本类型与引用类型**：区分栈上的基本值和堆上的对象引用。
- **控制流与方法**：掌握条件分支、循环、方法参数传递与返回值。
- **核心类库**：熟悉 `String`、包装类、`java.time` 与常用工具类的行为。

## 最小示例

```java
public class Hello {
    public static void main(String[] args) {
        System.out.println("Hello, Java");
    }
}
```

## 学习建议

先熟悉 JDK 版本与工具链，再通过小练习巩固语法。遇到异常时学会阅读堆栈信息，并继续学习异常处理与集合类。
