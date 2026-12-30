---
id: "point:spring-mvc-validation"
slug: "spring-mvc-validation"
title: "参数校验与统一异常处理"
summary: "使用 Bean Validation 校验请求参数，并通过 @RestControllerAdvice 返回一致的错误结构。"
difficulty: "进阶"
prerequisites:
  - "point:spring-boot-rest"
---

接口边界是防止脏数据进入业务层的第一道防线。参数校验和统一异常处理能让调用方稳定地理解错误原因。

## 核心概念

- **声明式校验**：在请求 DTO 上使用 `@NotBlank`、`@Size`、`@Min` 等注解，并在控制器参数上添加 `@Valid`。
- **错误收集**：把 `MethodArgumentNotValidException` 转换为包含字段和原因的响应。
- **统一异常处理**：使用 `@RestControllerAdvice` 集中处理业务异常、校验异常和未知异常。
- **错误响应契约**：固定错误码、消息和追踪 ID 字段，避免向前端泄漏堆栈细节。

## 最小示例

```java
@RestControllerAdvice
public class ApiExceptionHandler {
    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ApiError> handleValidation(MethodArgumentNotValidException error) {
        var fields = error.getBindingResult().getFieldErrors().stream()
            .map(item -> item.getField() + ": " + item.getDefaultMessage())
            .toList();
        return ResponseEntity.badRequest().body(new ApiError("VALIDATION_FAILED", fields));
    }
}
```

## 学习建议

为校验规则补充分支测试，覆盖空值、边界值和非法组合。保持错误响应结构稳定，方便前端和调用方统一处理。
