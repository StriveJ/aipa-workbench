# DSH 适配器：可行性验证（spike）

> 日期：2026-11-28。目标：确认工作台能否无人值守地把任务交给 DSH 执行。

## 结论

**可以。** DSH 自带一个自动化专用的 ACP（Agent Client Protocol）服务：

```
dsh --profile acp        # JSON-RPC over stdio
```

工作台作为 ACP 客户端，可以：`initialize` → `session/new` → `session/prompt` →
接收 `session/update` → `session/close`。整个过程不需要 GUI、不需要人点。

## 实测记录

```
initialize  → protocolVersion 1, agentInfo deepseek-harness-acp 0.0.1
session/new → sessionId 6839287d-...，configOptions 含 model（deepseek-v4-flash 等）
prompt      → "不要使用任何工具，用一句话回答：2+2 等于几？"
result      → {"stopReason":"end_turn"}
assistant   → "2+2 等于 4。"
close       → 正常
```

## 能力与限制（来自 `@deepseek-ai/dsh-acp` 文档）

| 能力 | 说明 |
|---|---|
| 多会话 | 一个连接可并行多个 session，互不影响 |
| 持久化 | `session/list` / `session/resume` / `session/close` 跨进程重启 |
| 模型选择 | `session/set_config_option` 切 model / reasoning_effort |
| 流式更新 | `session/update` 给助手消息、思考、工具生命周期 |
| 取消 | `session/cancel` 或 `$/cancel_request` |
| 权限 | `session/request_permission` 一次性 allow/reject，客户端可自动答 |

不支持：`session/load`、删除、fork、额外目录、SSE MCP、计划/终端/elicitation、
图像提示（当前 `image:false`）。

## 映射到工作台协议

| 工作台 | ACP |
|---|---|
| `dispatch(work_item)` | 启动 `dsh --profile acp`，`session/new {cwd}`，再 `session/prompt` |
| `status(execution)` | `session/update` 事件流：assistant chunk、tool call、config 变化 |
| `cancel(execution)` | `session/cancel` |
| `resume(work_item)` | `session/resume {sessionId}`（同一进程或重启后） |
| 产物 | 工具产生的文件/命令输出；ACP 不回传文件内容，需要按路径读取 |
| 审批 | 将 `session/request_permission` 映射为 L2 审批卡 |

## 风险

1. **无认证**：ACP 客户端被信任，能授权任意命令；工作台必须只在本机、只对自己 spawn 的进程开放。
2. **stdout 只能走协议**：日志必须走 stderr，否则会污染 JSON-RPC。
3. **一次一个 prompt**：同一 session 不能并发 prompt；工作台要串行化。
4. **profile 依赖**：`acp` 是随包发布的 profile；升级 DSH 后需要复测。
5. **产物读取**：文件类产物由工具写入路径，工作台需自行收集与哈希。

## 下一步

实现 `adapters/dsh/`：一个约 150–200 行的 ACP 客户端，提供 `dispatch/status/cancel/resume`，
并由工作台的 `POST /work-items/:id/dispatch` 调用。验收：用一条真实任务（给导入器加按轮过滤）
跑通"派单 → 执行 → 回传 → 验收"。
