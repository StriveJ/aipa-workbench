# AIPA 工作台 · 上下文交接（2026-12-03）

> 给新会话用。先读这份，再读 `docs/workbench-design-v3.md` 和 `docs/renders/workbench-v3-plan.html`。
> 本文只沉淀已讨论的结论与现状，不替代 AIPA 的记忆/价值文件。

## 0. 30 秒摘要

- **Workbench = Workspace（身体）+ 责任层（脊梁）+ 设备网格（手脚）。**
- **Hub = AIPA 的记忆、身份、快速对话入口**；不执行、不存产物。
- **AIPA 实例 = 长期记忆、价值、日报/复盘**；记忆只有一份。
- 不做"又一个 Odysseus"：workspace 层优先复用/评估 Odysseus，工作台只做它没有的 **多设备 + 移动控制 + 责任层 + AIPA 桥**。
- 当前真实可用的是"云控制面 + 家里执行器 + 任务/台账/拍板"；workspace 会话、手机控制、设备网格还没建，页面目前是设计稿。

## 1. 三个系统

| 系统 | 是什么 | 负责 | 不负责 |
|---|---|---|---|
| **AIPA 实例**（aipa-jun） | 个人长期记忆与价值系统 | 记忆、偏好、价值、日报/复盘、会话事件 | 执行任务、存产物、跑 agent |
| **AIPA Hub** | 对话/检索前端（豆包式） | 聊天、查资料、会话保存、`/task` 入口 | 任务状态机、闸门、台账、设备 |
| **AIPA Workbench** | 个人 AI 工作空间 + 控制面 | workspace、任务、闸门、台账、产物、设备网格 | 长期记忆、通用检索 |

关系：

```
Hub（记忆入口/快问） ──/task──▶ Workbench（项目/执行/责任）
        ▲                              │
        └──── 摘要/决策/结果回写 ──────┘
                     AIPA 实例（唯一记忆）
```

## 2. 定位与非目标

**定位**：单人、多机、可追责的个人 AI 工作空间；能在电脑上深工作，也能在手机上选设备、派活、审批、看产物。

**非目标**：

- 不做团队协作/组织权限/插件市场；
- 不做"只会聊天的壳"；
- 不在没有闸门/台账的情况下让 AI 自动改自己；
- 不重写聊天、文档、邮件、日历这些已被 Odysseus 做好的 workspace 能力。

## 3. 为什么是 v3

演化过程：

1. **v1 控制面**：任务状态机、闸门、决策卡、台账、DSH 执行器；
2. **v2 执行闭环**：Passkey、云部署、家里 agent 出站连云、沙盘、产物、验收、UI；
3. **v3 调整**：用户反馈"没有使用习惯、不像 Odysseus 那样能干活"，于是把 workspace 装回来，并把手机/多设备提为一等入口。

关键教训：

- 只做"责任层"会没人用；只做"桌面 agent"会正面输给 Odysseus；
- 产品必须同时有：**入口便利 + 执行能力 + 责任链**；
- 不要把"Hub 入口"和"Workbench workspace"对立，二者是分工。

## 4. 核心设计

### 4.1 三层架构

```
手机 PWA / 环境屏 / 手表 / 桌面壳
              │ HTTPS + WSS
              ▼
        Mesh Hub（云端）
  设备注册 / 中继 / 通知 / 任务元数据 / AIPA 桥
              │ 出站 WSS
              ▼
   每台电脑：Workspace Node
   ├─ Odysseus 或自研 workspace（chat/agent/tools/files/docs）
   ├─ 本地执行器（DSH / shell / MCP / 本地模型）
   ├─ 本地产物与明文
   └─ Node Adapter（presence/dispatch/stream/approval）
```

### 4.2 责任层（不可省）

- 任务状态机：`queued → routing → running → verifying → awaiting-close → done`；
- 闸门 L0–L3；不可逆五类永远先问（钱/删除/对外承诺/设备写/凭证）；
- 决策卡强制字段：推荐、把握、可逆性、错了的代价、**反方**、≥2 个已排除项、什么会改变结论；
- 只增台账：谁批的、在哪台机器、产物 sha、失败/回滚；
- 验收：命令检查 + 人工确认 + 产物 manifest。

### 4.3 设备网格与手机

- 每台电脑一个节点：标签（家里电脑 JUN / 公司电脑）、能力（code/doc/device）、负载、在线；
- 手机选设备再派活；离线进队列，不偷偷换机器；
- 所有节点**出站**连云，不开公网端口；
- 手机是遥控器 + 签字笔：聊天、派活、审批、预览；不做完整 IDE。

### 4.4 多形态

| Surface | 角色 |
|---|---|
| 桌面壳 | 深工作：完整会话/文件/diff/产物/台账 |
| 手机 PWA | 选设备、派活、审批、预览 |
| 环境屏（平板/墨水屏） | 常驻看板 + 一键拍板，默认脱敏 |
| 手表 | 通知 + 批准/拒绝 + 语音；不可逆回手机/桌面 |

### 4.5 隐私与身份

- Passkey 主登录，密码只做兜底；
- 5 分钟无操作锁（服务端会话失效），切后台模糊、通知脱敏；
- 云端默认只存任务名片/摘要；原文件留节点，手机按需流式拉取；
- 设备令牌可撤销，与 Passkey 分离。

### 4.6 多 agent / 成本 / 自进化（后置）

- 免费/付费路由：查询/提醒走免费；设计先免费起草再付费复审；代码付费实施 + 自动验收；
- 成本表 + 日预算 + 异常熔断；
- 自进化：scout → proposal → 克隆体 VM → 独立裁判 → 人批准；认证/台账/闸门不可自改。

### 4.7 AIPA 记忆桥

- Workbench 不复制记忆；只读检索 AIPA 记忆，任务结束后把摘要/决策回写；
- 现有 AIPA 记忆索引：489 条、`relations` 为 0；记忆图谱只有节点没有边。要做图，先补关系/人工确认，不要直接画毛线球。

## 5. 当前实现状态（2026-12-03）

### 已真实可用

| 能力 | 状态 |
|---|---|
| 云工作台 | `https://www.aipa-ai.cloud:8443`，v1.37，Node + SQLite + systemd |
| 任务/状态机/闸门/决策卡 | 可用 |
| 只增台账 | 可用 |
| DSH ACP 执行器 | 可用 |
| 家里 agent（JUN） | 在线，出站轮询，标注"家里电脑" |
| 沙盘 worktree + 任务级 diff/产物 | 可用 |
| 自动验收/应用产物/回滚入口 | 可用 |
| 风险哨兵 / 理解债 / 备份 / 执行器页 | 可用 |
| 测试 | 56 个通过 |

### 还没建

- Workspace 会话/文档/工具界面（目前只有任务/决策 UI）；
- 手机控制端（PWA）与设备选择；
- Mesh Hub / 云中继 / 多设备注册；
- 桌面壳、环境屏、手表；
- AIPA 记忆桥、成本/熔断、债务降速、生活空间隔离。

### AIPA / Hub / Git

- Hub：`https://www.aipa-ai.cloud/` 返回 200；
- 本机项目：`D:\code\Thinking\IIA\new\aipa-jun`；active project 常用 `aipa-workbench`；
- 2026-12-03 修复过一次严重脱节：本地曾 ahead 2 / behind 395；已合并并 push，HEAD `d9198019`；
- 之后公司电脑又推了 `4eb5f487`，本地当前 behind 1；`stash@{0}` 里是旧运行态，待确认后 drop；
- 12-02/12-03 日报因脱节曾误报 0，同步后实际为 1 条 / 4 条。

## 6. Odysseus 评估

[Odysseus](https://github.com/odysseus-dev/odysseus)：self-hosted AI workspace，Python/FastAPI + JS，Docker，AGPL-3.0，约 96k stars。

已有：Chat + Agents + MCP + Shell + 文件 + 本地模型 + RAG + 文档/邮件/日历 + ScheduledTask/TaskRun + Tool Approval + Evidence/Completion Contract + API Token + companion pairing。

缺：多设备注册/选择、云中继、移动 App、AIPA 桥、中文通知/Passkey。

结论：workspace 层重叠约 70–80%；不要自研整个 workspace，也不急于 fork。

三条路：

1. 自研 workspace：3–6 个月，不推荐；
2. fork Odysseus：AGPL + 双栈 + 上游合并痛；
3. **Odysseus 作节点 + 我们做 Mesh/责任层（推荐先验证）**。

1 天 spike：

- Docker 跑 Odysseus（7011）；
- 建 API Token，脚本调 chat/stream；
- 手机浏览器试 companion pairing；
- 记录哪些接口可复用、哪些要适配器。

## 7. 路线

| 阶段 | 内容 |
|---|---|
| **P0（1 周）Mesh MVP** | 设备注册/在线；手机 PWA 选设备、发一句话、看流式回复；节点适配器；先不做闸门 |
| **P1（2 周）派活与责任层** | 手机建任务/审批/产物；任务/验收/闸门/台账接 Mesh；企微通知 + Passkey；AIPA 桥 v0 |
| **P2（1 个月）多形态** | 桌面壳、环境屏、手表；成本/风险/债务；免费/付费路由 |
| **P3** | 自进化：scout → proposal → 克隆体 VM → 裁判 → 人批准 |

## 8. 四个待拍板

1. **Workspace 底座**：先用 Odysseus 验证，还是自研最小 chat+agent？
2. **手机端**：PWA 优先，还是原生 App？
3. **云端数据边界**：只存任务名片/摘要，还是允许存会话正文？
4. **AGPL**：仅自用，还是以后产品化/闭源分发？

## 9. 还未做的关键缺口

- 决策后 7 天复盘（outcome/regret）；
- 未还债自动降速 20%；
- 生活空间双库隔离；
- 成本表 + 日预算 + 熔断；
- 5 分钟锁、设备撤销、限流；
- 多设备选择与第二台设备接入；
- 记忆关系图补边与确认；
- 备份异地化；
- 一条龙交付（项目→方案→拆任务→验收）的串联；
- 指标：决策数/周、返工率、债务清理、节省时间。

## 10. 关键文件与入口

工作台仓库：`D:\code\Thinking\IIA\new\aipa-workbench`

- `docs/workbench-design-v3.md` — 本方案的文字版
- `docs/renders/workbench-v3-plan.html` — v3 可视化
- `docs/renders/workbench-all-pages.html` — 15 页页面设计稿
- `docs/design-review-2026-12-01.md` — 上一轮设计复审
- `docs/adapter-agent-v0.md` — 执行器桥接
- `docs/backup.md` — 备份/恢复
- 云入口：`https://www.aipa-ai.cloud:8443`（Passkey）
- 本地 agent：`agent/worker.mjs`，配置 `data/agent.json`

AIPA 实例：`D:\code\Thinking\IIA\new\aipa-jun`

- 项目配置：`user-space/projects/aipa-workbench/project.yaml`
- 记忆索引：`state/hosts/jun-thinkpad/memory-index.json`（489 条，relations 0）
- AIPA 技能入口：`.dsh/skills/aipa/SKILL.md`

## 11. 新会话建议开场

> 读 `D:\code\Thinking\IIA\new\aipa-workbench\docs\workbench-context-handover-2026-12-03.md` 和 `docs/workbench-design-v3.md`。  
> 先复述三个系统边界和四个待拍板，不要写代码；然后给 Odysseus 1 天 spike 的执行清单。

第一件事建议：**拍四个决定 → 做 Odysseus spike → 再决定 P0 Mesh MVP 的实现栈**。

## 12. 会话状态

- AIPA SID：`74752ba5-3591-4e42-b98a-0e64d3a71565`
- active project：`aipa-jun` / 工作台讨论常用 `aipa-workbench`
- `/aipa` 上下文预算 32000 会被阻塞（必需约 80KB），本次用 120000 加载
- 每次 /aipa 回复仍需 `[时间戳] + AIPA 1.0 与你协作：` 开头
- 秘密（webhook、token、密码）不写入本文档
