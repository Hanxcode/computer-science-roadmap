---
id: "point:spring-boot-rest"
slug: "spring-boot-rest"
title: "Spring Boot REST 接口"
summary: "使用 Spring MVC 控制器、请求映射和响应状态码实现清晰稳定的 RESTful 接口。"
difficulty: "进阶"
prerequisites:
  - "point:spring-ioc"
---

Spring Boot 让 Web 应用的启动和配置变得简单。设计 REST 接口时，需要关注资源建模、HTTP 语义、状态码和接口契约。

## 核心概念

- **控制器与映射**：使用 `@RestController`、`@RequestMapping`、`@GetMapping` 等注解声明路由。
- **请求与响应**：通过 `@PathVariable`、`@RequestParam`、`@RequestBody` 绑定输入，返回 DTO 而不是持久化实体。
- **HTTP 语义**：GET 查询、POST 创建、PUT/PATCH 更新、DELETE 删除，并返回恰当的 2xx/4xx 状态码。
- **分层结构**：控制器负责协议转换，服务层承载业务规则，仓储层负责数据访问。

## 最小示例

```java
@RestController
@RequestMapping("/api/points")
public class PointController {
    private final PointService service;

    public PointController(PointService service) {
        this.service = service;
    }

    @GetMapping("/{slug}")
    public PointResponse get(@PathVariable String slug) {
        return service.findBySlug(slug);
    }
}
```

## 学习建议

把接口输入输出定义成明确的 DTO，并为其编写集成测试。下一阶段应学习参数校验和统一异常响应，保证错误信息可预测。
