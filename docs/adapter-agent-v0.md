# 执行器桥接 v0（家里 agent 出站连云）

> 2026-11-30。目标：云上拍板后，家里的电脑真的去执行，而不是停在 `running`。

## 架构

```
云工作台（公网，Passkey 登录）
  ▲ 出站 HTTPS（x-agent-token）
  │
家里 agent（常驻，Windows）
  → GET /agent/next         领取一个 queued 任务
  → 本地 DSH（ACP）执行
  → POST /agent/report      回传步骤与结果
```

不开公网端口；agent 只做出站请求。

## 协议

| 端点 | 鉴权 | 作用 |
|---|---|---|
| `GET /agent/ping` | agent token | 健康检查 |
| `GET /agent/next` | agent token | 领取最早排队的任务；无任务返回 204 |
| `POST /agent/report` | agent token | `{id, execution_id, status, steps, text, artifacts?}` |

领取时服务端完成 `queued → routing → running`，并创建 `execution`（`executor: native`，记设备名）。
上报 `done` → `verifying`；上报 `failed` → `blocked`。两者都写台账。

## 运行

```powershell
node agent/worker.mjs
```

配置优先读环境变量，其次读 `data/agent.json`（gitignored）：

```json
{ "cloud": "https://www.aipa-ai.cloud:8443", "token": "...", "device": "DESKTOP-3FBEMTL", "cwd": "D:/code/.../aipa-workbench", "pollMs": 5000 }
```

日志写到 `data/agent.log`（JSONL）。

## 开机自启

`agent/start-agent.vbs` 用隐藏窗口启动 worker；注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 下 `AIPA Agent Bridge` 指向它。不需要管理员权限。

## 产物回传

任务结束后 agent 收集：

- `git status --porcelain` → `status.txt`；
- `git diff` + `--cached` → `patch.diff`。

通过 `POST /agent/report` 的 `artifacts: [{type, name, content}]` 上报；云端写入 `data/artifacts/<任务 id>/`，计算 sha256，任务卡里只存路径与哈希，不再存正文。

产物是**任务级**的：开工前用临时 index 生成一个快照 commit（不动工作区），收工时 `git diff <snapshot>`，只报本任务造成的改动与新增文件。

## 能力路由

任务带 `capability`（`code|device|doc|browser`，默认 `code`）。agent 在 `x-agent-capabilities` 里声明自己能干什么，`/agent/next` 只返回匹配的任务；不匹配的任务留在队列里等对应设备。

当前家里 agent 声明：`["code","doc"]`。

## 沙盘

`data/agent.json` 里 `"sandbox": true`（或 `WB_AGENT_SANDBOX=1`）时，每个任务在 `git worktree add --detach` 出来的临时工作区里执行，主仓库完全不动；任务结束后 worktree 被删除，产物照常回传。要落地到主仓库，需要显式的应用步骤。

## 在线状态

agent 启动、领任务、收工和空闲轮询时都会 `POST /agent/heartbeat`（30 秒节流），上报设备名、能力、当前任务和是否沙盘。云端存 `agents` 表；`GET /agents` 返回：

- `online`：90 秒内有心跳；
- `load`：该设备当前 `running` 的任务数；
- `capabilities`、`current_task`、`last_seen`。

指挥中心的执行器卡片读这个接口，离线显示最后在线时间。

## 验收自动化

acceptance 里带 `check.command` 的条目，agent 会在任务工作区（沙盘时是临时 worktree）里执行：

```json
{ "id": "a1", "text": "命令退出 0", "verify": "auto", "check": { "command": "echo ok" } }
```

- 超时 120 秒，输出截尾 2000 字符；
- 上报 `checks: [{id, command, ok, exit_code, output, ms}]`；
- 全部命令通过且没有 `manual` 条目 → 云端直接进 `awaiting-close`；
- 有命令失败 → 留在 `verifying`，等你看；
- 只有人工验收 → 留在 `verifying`。

## 收尾与验收界面

`/task?id=<任务>` 是任务详情页：

- 显示状态、能力、执行器、验收检查（含输出）、产物哈希、执行步骤、完整台账；
- 按状态给动作：`verifying` → 通过/失败；`awaiting-close` → 完成/退回重做；`awaiting-approval` → 去拍板；运行中/阻塞 → 取消；
- 产物可直接在页面里查看（`/work-items/:id/artifacts/:name`，需要登录）；
- 指挥中心的进行中/阻塞任务点进去就是这一页。

## 应用产物（落地）

```powershell
node agent/apply.mjs --id <任务 id> --check   # 只检查能不能干净应用
node agent/apply.mjs --id <任务 id>          # 交互确认后应用
node agent/apply.mjs --id <任务 id> --yes    # 不确认
```

流程：agent token 从云端取 `patch.diff` → `git apply --check` → 确认 → `git apply` → 台账写 `applied`。
只上报了新文件、没有 `patch.diff` 的任务不能走这条路，需要手工处理文件产物。

也可以从任务页点「应用产物」：云端记 `apply_requested` 和 `apply-requested` 台账，家里 agent 每轮拉 `/agent/commands`，检查并应用后回写 `applied`，同时清掉请求。界面上不会出现"已应用但没记"的状态。

## 安全

- agent token 与用户 Passkey 完全分离；泄露只影响领取/上报，不能读用户 API；
- token 存在云 systemd 环境变量，不进仓库；
- 领取的任务由 agent 在本机执行，权限等于本机用户；
- 不可逆动作仍受工作台闸门约束（v0 未接沙盘，先按 L1 任务测试）。

## 已验证

- 本机 e2e：claim → DSH 执行 → `verifying`，2 步，台账完整；
- 云端 e2e：家里 agent 连云领取 `wb-20261130-3d5b`，执行后云上状态 `verifying`；
- 产物：`wb-20261130-eb30` 只上报任务新建的 `scoped-test.txt`，仓库里故意留的 `dirty-test.txt` 没被算进去；
- 能力路由：`device` 任务 20 秒后仍是 `queued`，`code` 任务被 `DESKTOP-3FBEMTL` 领走并执行；
- 沙盘：`wb-20261130-10bd` 在临时 worktree 里创建文件，产物回传，主仓库没有该文件，worktree 已清理；
- 落地：`wb-20261130-4d22` 产出 `patch.diff`，`agent/apply.mjs --check` 通过后应用，README 多出一行，台账写 `applied`；
- 界面应用：同一任务从任务页请求应用，agent 轮询 `/agent/commands` 后自动应用，台账 `apply-requested` → `applied`，请求自动清除；
- 验收：`wb-20261130-3cea` 命令检查通过 → `awaiting-close`；`wb-20261130-fbdb` 命令失败 → 留在 `verifying`，失败输出已记录；
- 收尾：在任务页点「完成」后 `done`，台账写 `closed: awaiting-close -> done`；
- 自启：注册表 Run 项已写入，VBS 隐藏启动，`data/agent.log` 出现 `started`；
- 47 个测试全过。

## 下一步

1. 沙盘产物落地：显式 apply/merge + 冲突处理；
2. 多设备在线状态与负载（现在只按能力匹配）；
3. 验收自动跑 acceptance 命令；
4. 任务详情里直接预览 diff。
