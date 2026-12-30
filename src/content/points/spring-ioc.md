---
id: "point:spring-ioc"
slug: "spring-ioc"
title: "Spring IoC 与依赖注入"
summary: "理解 Spring 容器如何管理 Bean 生命周期，并通过构造器注入组织应用依赖。"
difficulty: "进阶"
prerequisites:
  - "point:oop-design"
---

Spring 的核心是控制反转（IoC）容器：对象的创建、装配和生命周期由容器负责，业务代码只声明依赖。

## 核心概念

- **Bean 与容器**：通过组件扫描、配置类或启动类注册 Bean，由 `ApplicationContext` 管理。
- **依赖注入**：优先使用构造器注入，便于保证依赖不可变和不可为空。
- **作用域**：理解单例与请求作用域的区别，避免在单例 Bean 中保存可变请求状态。
- **自动配置**：Spring Boot 根据类路径和配置自动装配常见基础设施。

## 最小示例

```java
@Service
public class OrderService {
    private final OrderRepository repository;

    public OrderService(OrderRepository repository) {
        this.repository = repository;
    }
}
```

## 学习建议

画清楚 Bean 之间的依赖方向，避免循环依赖。理解配置绑定和条件装配后，可以继续构建 REST 接口与数据访问层。
