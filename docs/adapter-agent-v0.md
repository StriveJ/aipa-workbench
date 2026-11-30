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

## 安全

- agent token 与用户 Passkey 完全分离；泄露只影响领取/上报，不能读用户 API；
- token 存在云 systemd 环境变量，不进仓库；
- 领取的任务由 agent 在本机执行，权限等于本机用户；
- 不可逆动作仍受工作台闸门约束（v0 未接沙盘，先按 L1 任务测试）。

## 已验证

- 本机 e2e：claim → DSH 执行 → `verifying`，2 步，台账完整；
- 云端 e2e：家里 agent 连云领取 `wb-20261130-3d5b`，执行后云上状态 `verifying`；
- 产物：`wb-20261130-d89a` 上报 `status.txt`，云端落盘 `data/artifacts/<id>/status.txt`，带 sha256；
- 自启：注册表 Run 项已写入，VBS 隐藏启动，`data/agent.log` 出现 `started`；
- 41 个测试全过。

## 下一步

1. agent 常驻化的更稳形态（Windows 服务，掉线自动重启）；
2. 多设备路由（按能力与在线状态）；
3. 沙盘与回滚在 agent 侧执行；
4. 产物预览（任务详情里直接看 diff）。
