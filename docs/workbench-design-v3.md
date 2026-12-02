# 工作台设计调整 v3（2026-12-02）

> 可视化版本：[workbench-v3-plan.html](renders/workbench-v3-plan.html)

## 0. 变更摘要

前两版把 Workbench 收窄成"任务/闸门/台账"的控制台。根据最近讨论，目标改为：

> **一个 Odysseus 式的个人 AI 工作空间，加上移动端访问/控制/派活，以及多设备呈现；任务责任层仍然保留。**

调整点：

1. Workbench 重新包含 **workspace 层**：会话、agent、工具、文件、文档；
2. 手机不再只是"拍板页"，而是 **一等入口**：选设备、聊天、派活、审批、看产物；
3. 每台电脑是 **一个 workspace 节点**，云端是 **Mesh Hub**（注册、中继、通知、AIPA 桥）；
4. Hub 仍是 AIPA 记忆与快速对话入口，不和 Workbench 抢记忆；
5. 责任层（闸门/决策卡/台账/验收）保留，作为与普通 workspace 的差异。

## 1. 一句话定位

**Workbench = 工作空间（身体）+ 责任层（脊梁）+ 设备网格（手脚）。**

- 工作空间：像 Odysseus 一样，能聊天、用工具、读写文件、出文档；
- 责任层：什么事谁批的、在哪台机器跑、产物是什么、能不能回滚；
- 设备网格：手机选家里/公司电脑，环境屏/手表只做呈现与拍板。

Hub 不重复这些，它负责 AIPA 的记忆、检索、身份与"以前怎么看"。

## 2. 三层架构

```
手机 PWA / 环境屏 / 手表 / 桌面壳
              │  HTTPS + WSS（只带摘要与指令）
              ▼
        Mesh Hub（云端）
  设备注册 / 中继 / 通知 / 任务元数据 / AIPA 桥
              │  出站 WSS
              ▼
   每台电脑：Workspace Node
   ├─ Odysseus 或自研 workspace（chat/agent/tools/files/docs）
   ├─ 本地执行器（DSH / shell / MCP / 本地模型）
   ├─ 本地产物与明文数据
   └─ Node Adapter（presence / dispatch / stream / approval）
```

## 3. 职责边界

| 层 | 负责 | 不负责 |
|---|---|---|
| AIPA Hub | 记忆、检索、身份、快速问答、`/task` 入口 | 执行、产物、设备 |
| Workbench Mesh Hub | 设备、任务元数据、中继、通知、AIPA 桥 | 聊天正文、文件、产物 |
| Workspace Node | 会话、agent、工具、文件、文档、本地模型 | 跨设备调度、长期记忆 |
| 责任层（Workbench） | 验收、闸门、决策卡、台账、回滚 | 通用问答、文档编辑 |

## 4. 核心流程

### 手机派活

```
手机选设备 → 发一句话/文件 → Mesh Hub 转发
→ 节点 workspace 执行 → 流式进度 → 需要拍板时推送
→ 手机看反方/产物 → 批准 → 节点继续 → 完成通知
```

### 桌面深工作

桌面壳直接连本机节点：完整会话、文件、diff、产物检查器、台账。

### 环境屏/手表

只订阅 Mesh Hub 的摘要事件：待拍板数、正在跑、风险；手表只做批准/拒绝。

## 5. 模块清单（调整后）

### Workspace 层（优先复用 Odysseus）

- Chat + Agent Runtime
- 工具 / MCP / Shell / 文件
- 文档编辑器
- 本地模型 / 模型路由
- Memory / RAG
- 定时任务与触发

### 责任层（自研）

- 任务与验收标准
- L0–L3 闸门、不可逆五类
- 决策卡（反方/代价/排除项/触发条件）
- 只增台账
- 产物 manifest / 验收 / 应用 / 回滚

### 网格层（自研）

- 设备注册、在线、能力、负载
- 手机选设备与任务路由
- 云中继（出站 WSS）
- 通知（企业微信/Passkey）
- AIPA 记忆桥
- 环境屏/手表轻客户端

## 6. 数据与隐私

| 数据 | 归属 |
|---|---|
| 会话正文、文件、产物 | 节点本地 |
| 任务/决策/台账元数据 | Mesh Hub（可只存哈希/摘要） |
| 长期记忆 | AIPA 实例 |
| 设备密钥 | 节点 / 安全存储 |
| 手机令牌 | Mesh Hub 短时会话 + Passkey step-up |

原则：云端默认只存"任务名片"和摘要；原文件留在节点，手机按需流式拉取。

## 7. Workspace 层：自研还是 Odysseus

| 方案 | 成本 | 风险 | 结论 |
|---|---|---|---|
| 自研 workspace | 3–6 个月 | 功能追不平 | 不推荐 |
| Fork Odysseus | 中 | AGPL、Python/JS、合并上游 | 暂不 |
| **Odysseus 作为节点 + 我们做 Mesh/责任层** | 低–中 | 适配器、AGPL 边界 | **推荐先验证** |

Odysseus 已有：FastAPI API Token（chat/todos/docs/email/calendar/memory scopes）、companion pairing、ScheduledTask/TaskRun、Tool Approval、Evidence/Completion Contract。

它缺的：多设备注册/选择、云中继、移动 App、AIPA 桥、环境屏/手表。

## 8. 分阶段

### P0（1 周）Mesh MVP

- 设备注册 + 在线状态；
- 手机 PWA：选设备、发一句话、看流式回复；
- 节点适配器：接 Odysseus 或 DSH；
- 不做任务/闸门（先验证"能用"）。

### P1（2 周）派活与责任层

- 手机建任务、看进度、审批、预览产物；
- 任务/验收/闸门/台账接到 Mesh；
- 企业微信通知 + Passkey；
- AIPA 记忆桥 v0（任务摘要回写）。

### P2（1 个月）多形态与打磨

- 桌面壳（托盘、本地 workspace、任务面板）；
- 环境屏、手表；
- 成本/风险/理解债；
- 多 agent 免费/付费路由。

### P3 自进化

- scout / proposal / 克隆体 VM / 独立裁判 / 人批准。

## 9. 需要拍板

1. Workspace 层：先用 Odysseus 验证，还是自研最小 chat+agent？
2. 手机端：PWA 优先，还是直接原生？
3. 云端默认：只存任务名片/摘要，还是允许存会话正文？
4. AGPL：仅自用，还是以后要产品化/闭源分发？
