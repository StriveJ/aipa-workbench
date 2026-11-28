# Server v0 设计（控制面骨架）

> 目标：先把"任务 + 状态机 + 台账"跑通，不接执行器。执行器留给 v0.2。
> 原则：零运行时依赖、可本地跑、每条状态变化都进台账。

## 一、技术选择

| 项 | 选择 | 理由 |
|---|---|---|
| 运行时 | Node 24（已装） | 本机已有，原型和脚本同栈 |
| HTTP | 内置 `node:http` + 手写路由 | 端点数得过来，先不引框架 |
| 存储 | 内置 `node:sqlite`（`DatabaseSync`） | 零依赖、事务、查询都够用 |
| 测试 | `node:test` | 同样零依赖 |
| 版本 | `GET /version` 读 `VERSION` 文件 | 台账与 UI 用同一个版本串 |

## 二、数据表

```sql
work_items(id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)
ledger(id TEXT PRIMARY KEY, at TEXT NOT NULL, work_item_id TEXT NOT NULL,
       actor TEXT NOT NULL, action TEXT NOT NULL, basis TEXT, result TEXT,
       protocol TEXT NOT NULL, version TEXT NOT NULL)
```

- `work_items.data` 存完整 JSON（与 `work-item.schema.json` 对齐）；
- `ledger` 只插入，不更新、不删除；
- 复杂查询先不做，v0 用内存过滤。

## 三、API（v0）

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/version` | `{version, protocol}` |
| POST | `/work-items` | 创建任务；缺 acceptance 拒绝 |
| GET | `/work-items` | 列表，支持 `state` `project` 过滤 |
| GET | `/work-items/:id` | 任务详情 + 最近台账 |
| POST | `/work-items/:id/approve` | 审批通过（L2/L3） |
| POST | `/work-items/:id/close` | 确认收尾（你） |
| POST | `/work-items/:id/reopen` | 退回执行 |
| POST | `/work-items/:id/cancel` | 取消 |
| POST | `/work-items/:id/verify` | 验收结果（执行器/验收者） |
| GET | `/ledger` | 台账，支持 `work_item_id` 过滤 |

动作端点而不是统一 `/transition`：每个动作的参数和权限不同，分开更好审计。

## 四、状态迁移（服务端强制）

| 当前 | 动作 | 允许角色 | 下一状态 |
|---|---|---|---|
| — | create | user | `queued`（缺 acceptance → 拒绝创建） |
| `queued` | dispatch | workbench | `routing` |
| `routing` | ack | executor | `running` |
| `running` | request-approval | workbench | `awaiting-approval` |
| `running` | verify | verifier | `verifying` |
| `verifying` | pass | verifier | `awaiting-close` |
| `verifying` | fail | verifier | `running`（≤2 次）或 `awaiting-approval` |
| `awaiting-approval` | approve | user | `running` 或 `awaiting-close`（按 `resume_to`） |
| `awaiting-approval` | cancel | user | `cancelled` |
| `awaiting-close` | close | user | `done` |
| `awaiting-close` | reopen | user | `running` |
| `blocked` | dispatch | workbench | `queued` |
| 非终态 | cancel | user | `cancelled` |

非法迁移返回 `409` 并写一条 `denied` 台账（不改变状态）。

## 五、v0 验收标准

1. `GET /version` 返回与 `VERSION` 文件一致；
2. 创建缺 `acceptance` 的任务返回 `400`；
3. 合法迁移链 `queued→routing→running→verifying→awaiting-close→done` 全部成功；
4. 非法迁移返回 `409`，状态不变；
5. 每次成功迁移写一条台账，`protocol` 与 `version` 都在；
6. 台账接口可按任务过滤，且不能删改；
7. 全部测试 `node --test` 通过（≥8 个用例）。

## 六、目录

```
server/
  index.mjs        启动 HTTP
  router.mjs       路由与参数
  store.mjs        SQLite 读写 + 台账
  states.mjs       状态机与角色校验
  test/server.test.mjs
data/              workbench.db（gitignore）
```

## 七、待确认

- S1：零依赖（node:http + node:sqlite）可以吗？还是你希望用 Fastify/Express？
- S2：动作端点（approve/close/verify…）可以吗？还是统一 `/transition`？
- S3：v0 先不接执行器，只验证任务与台账——可以吗？
