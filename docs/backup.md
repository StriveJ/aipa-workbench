# 备份与恢复（v1.37）

## 自动备份

云服务器 systemd：

- `aipa-workbench-backup.timer`：每天 **03:20** 触发，开机补跑；
- `aipa-workbench-backup.service`：执行 `scripts/backup.mjs`；
- 输出到 `/home/ubuntu/aipa-workbench/data/backups/`；
- 文件 `workbench-YYYY-MM-DD-HHMM.db.gz`，保留最近 **14** 份。

实现：`VACUUM INTO` 生成一致快照（不锁库），gzip，sha256，按时间清理旧文件。

## 手动跑

```bash
node scripts/backup.mjs --db data/workbench.db --out data/backups --keep 14
```

## 恢复

```bash
gzip -dc data/backups/workbench-XXXX.db.gz > /tmp/restore.db
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/tmp/restore.db');console.log(db.prepare('PRAGMA integrity_check').get())"
# 停服务 → 替换 data/workbench.db → 启服务
```

首次恢复演练结果：

```
integrity {"integrity_check":"ok"}
items 15
ledger 94
```

## 还没做

- 备份落在同一块盘：磁盘坏 = 主库和备份一起没。下一步要推到对象存储或另一台机器；
- 没有自动恢复演练与告警；
- WAL 模式未显式开启（当前快照一致性由 VACUUM INTO 保证）。

## 执行器页

`/executors` 由 `/agents` 驱动，显示标签、主机名、能力、负载、沙盘/直写、当前任务和最后心跳；每 10 秒刷新。指挥中心的执行器卡片右上角「全部」进入。
