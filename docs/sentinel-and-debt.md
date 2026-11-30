# 风险哨兵与理解债复盘（v1.26）

## 风险哨兵

五条确定性规则，扫描当前任务，不调用模型；`GET /risks`，每次请求实时计算。

| 规则 | 触发条件 | 级别 |
|---|---|---|
| `stale-running` | `running` 且 30 分钟没更新 | 高 |
| `approval-waiting` | `awaiting-approval` 且 12 小时没人拍板 | 中 |
| `blocked` | 状态为 `blocked` | 高 |
| `repeat-failure` | `failures >= 2` | 中 |
| `irreversible-pending` | 待拍板且 `decision.irreversible = true` | 高 |

界面：

- 指挥中心「风险哨兵」卡片显示前 4 条，点进任务详情；
- `/risk-sentinel` 独立页，列出规则、说明、最后更新时间。

刻意不做：预测、打分、模型判断。每条警报都能从任务字段直接解释。

## 理解债

数据仍然只走台账：`debt-accrued` / `debt-repaid`，不新增表。

- 可以挂在具体任务上，也可以挂 `debt-log`（不依赖任务）；
- `GET /debt` 返回 `accrued / repaid / outstanding` 与最近 50 条；
- `POST /debt {action: accrue|repay, summary, work_item_id?, space?}`。

界面 `/debt-review`：

- 三个数字：未还、累计、已还；
- 记一笔 / 还一笔；
- 30 分钟复盘倒计时 + 三个问题：
  1. 这周哪些东西"能跑但我说不清为什么"？
  2. 哪笔债其实可以删掉，而不是还？
  3. 下周只还一笔，选哪一笔？

## 还没做

- 未还债务**自动降低自动执行比例 20%**：需要定义"自动执行"的边界；
- 周复盘提醒（到时间主动推企业微信）；
- 债务与任务类型的统计关联。

## 验证

- 哨兵单测覆盖五条规则与安静看板；
- 债务单测覆盖"无任务记债 → 偿还 → outstanding 归零"；
- 51 个测试全过。
