# Protocol v0.1

> 工作台与执行器之间的契约。先内嵌在仓库里，等第一个适配器跑通后再抽成独立包。
> 应用版本（`vX.Y-YYYYMMDD-HHMMSS`）与协议版本（`0.1`）分开：应用可以天天变，协议只在破坏兼容时升。

## 1. 对象

### 1.1 work_item（任务）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | `wb-YYYYMMDD-xxxx`，创建后不变 |
| `title` | string | 是 | 动词开头，一段工作的名字 |
| `project` | string | 是 | 项目/空间 |
| `request` | string | 是 | 用户原话，保留不改 |
| `acceptance` | array | 是 | 验收标准，至少 1 条；每条可自动或人工验证 |
| `gate` | enum | 是 | `L0` `L1` `L2` `L3` |
| `phase` | enum | 是 | `planning` `build` `delivery`；`planning` 期间不进入执行 |
| `plan_ref` | object | 否 | `{path, version}`：定稿方案文档；`phase=build` 必填 |
| `state` | enum | 是 | 见第 2 节 |
| `executor` | object | 否 | `{kind, ref, session_id}`；`kind` ∈ `workbuddy` `dsh` `trae` `native` |
| `executions` | array | 否 | 每次运行一条，重试/换机只追加 |
| `artifacts` | array | 否 | 产物与证据 |
| `approvals` | array | 否 | 审批记录 |
| `rollback` | object | 否 | `{kind: git\|snapshot\|command, ref}`；L2/L3 必填 |
| `version` | string | 是 | 协议版本，如 `0.1` |
| `created_at` / `updated_at` | string | 是 | ISO 8601 |

**acceptance 条目**：

```json
{ "id": "a1", "text": "--from-turn/--to-turn 生效，含边界", "verify": "auto", "check": { "command": "node --test server/test" } }
```

`verify` 取 `auto`（验收者跑 `check.command`）或 `manual`（必须你确认）；`check` 可选，但 `auto` 且没有 `check` 的条目只能人工验。

### 1.2 execution（一次运行）

```json
{
  "id": "ex-1",
  "executor": "dsh",
  "session_id": "session-...",
  "started_at": "...",
  "ended_at": "...",
  "result": "done|failed|cancelled",
  "steps": [{ "at": "...", "role": "executor|verifier", "kind": "message|tool|verification", "summary": "..." }]
}
```

### 1.3 artifact（产物）

```json
{ "id": "art-1", "type": "plan|diff|file|log|test-report|summary|screenshot|link",
  "path": "...", "sha256": "...", "source": "dsh", "verify": "sha256|manual" }
```

### 1.4 approval（审批）

```json
{ "id": "ap-1", "scope": "commit:local-branch", "options": ["allow","show-diff"],
  "decision": "allow", "by": "user", "at": "...", "expires_at": "...", "basis": "L2" }
```

v1 审批超时 = 一直等，不自动决定。

### 1.5 ledger（台账，只增不改）

```json
{ "id": "lg-1", "at": "...", "work_item_id": "wb-...", "actor": "user|workbench|executor|verifier",
  "action": "created|dispatched|acknowledged|requested-approval|approved|rejected|executed|verified|failed|closed|reopened|blocked|cancelled|denied|corrected",
  "basis": "ap-1 或 permission id 或 null", "result": "...", "version": "v0.3-..." }
```

`version` 记产生这条记录的工作台版本，便于追溯。

### 1.6 permission（权限）

```json
{ "action_class": "device-write", "scope": "project:URD450", "mode": "ask|auto",
  "expires_at": "...", "granted_by": "user", "evidence": ["ap-3","ap-7","ap-9"] }
```

## 2. 状态机

| 当前 | 事件 | 下一状态 | 谁触发 |
|---|---|---|---|
| — | create | `queued` | 用户/工作台 |
| `queued` | plan finalized | `routing` | 用户确认方案 |
| `queued` | missing acceptance | `blocked` | 工作台 |
| `routing` | executor ack | `running` | 执行器 |
| `running` | gate request | `awaiting-approval` | 工作台 |
| `running` | executor done | `verifying` | 执行器 |
| `running` | executor lost / unknown | `blocked` | 工作台 |
| `verifying` | pass | `awaiting-close` | 验收者 |
| `verifying` | fail（≤2 次） | `running` | 验收者 |
| `verifying` | fail（第 3 次） | `awaiting-approval` | 验收者 |
| `awaiting-approval` | approve | `running` 或 `awaiting-close` | 用户 |
| `awaiting-approval` | reject | `cancelled` | 用户 |
| `awaiting-close` | user close | `done` | 用户 |
| `awaiting-close` | user reopen | `running` | 用户 |
| `blocked` | reroute | `queued` | 工作台 |
| `blocked` | needs user | `awaiting-approval` | 工作台 |
| 任意非终态 | cancel | `cancelled` | 用户 |

终态：`done` `failed` `cancelled`。`blocked` 不是终态，必须有下一步。

## 3. 适配器接口（最小四动作）

```
dispatch(work_item) -> {execution_id, session_id}
status(execution_id) -> {state, steps[], artifacts[]}
cancel(execution_id) -> {ok}
resume(work_item, context) -> {execution_id}
```

拿不到状态时返回 `{state:"unknown"}`，工作台标 `blocked`，**不猜**。

## 4. 兼容规则

- 加字段：兼容，协议版本不变；
- 改语义/删字段：协议版本 +0.1，旧字段保留一个版本；
- 事件与台账只增不改；修正用新记录 + `corrects` 字段。

## 5. 待确认

- P1：`work_item` 没有 `acceptance` 是否允许进 `running`？（我建议不允许，先补齐）
- P2：`blocked` 超时后是否自动转 `awaiting-approval`？
- P3：台账是否记录协议版本 + 应用版本两个字段？
