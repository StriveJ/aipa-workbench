# WorkBuddy 适配器：可行性验证（spike）

> 日期：2026-11-28。目标：确认工作台能否把任务交给 WorkBuddy 执行。

## 找到了什么

WorkBuddy 自带 `@genie/agent-cli`（`codebuddy` CLI），支持**无头模式**：

```
node "<WorkBuddy>\resources\app.asar.unpacked\cli\dist\codebuddy-lite-wb.mjs" \
  -p "<prompt>" --output-format stream-json \
  --permission-mode bypassPermissions --model auto
```

关键参数：

| 参数 | 作用 |
|---|---|
| `-p, --print` | 非交互，打印结果后退出 |
| `--output-format stream-json` | 逐行 JSON 事件，可映射成步骤流 |
| `--permission-mode bypassPermissions` | 不弹权限确认 |
| `-c / -r` | 继续最近会话 / 恢复指定 session |

注意：`bin/codebuddy` 这个入口在当前安装里缺 `dist/codebuddy`，会报 `MODULE_NOT_FOUND`；
直接跑 `dist/codebuddy-lite-wb.mjs` 可用。升级后需要复测这个路径。

## 实测

```
- 帮助信息正常，确认 -p / stream-json / --permission-mode 均存在
- 真实调用：返回 "Authentication required. Please use /login command to sign in"
```

**结论：链路成立，但 CLI 需要一次性登录。** 桌面 App 已登录不代表 CLI 已登录，两者凭据分开。

## 登录（一次性）

```powershell
node "D:\software\WorkBuddy\resources\app.asar.unpacked\cli\dist\codebuddy-lite-wb.mjs"
# 进入交互界面后执行 /login，按提示扫码
```

登录后工作台即可用 `executor: "workbuddy"` 派单，不需要再改代码。

## 映射到工作台

| 工作台 | WorkBuddy CLI |
|---|---|
| `dispatch` | `-p <prompt> --output-format stream-json` |
| 步骤流 | `assistant` 事件的 text / tool_use 块 |
| 结果 | `result` 事件 |
| 续接 | `-r <sessionId>`（v0.2 再接） |
| 取消 | 杀掉进程（v0 行为） |

## 风险

1. **认证**：CLI 与桌面 App 凭据分离，需要单独登录；
2. **内部 CLI**：路径与参数随 WorkBuddy 升级可能变化，需要版本探测；
3. **权限**：`bypassPermissions` 等于不做工具确认，工作台必须自己守住闸门；
4. **产物**：与 DSH 一样，文件产物靠路径收集，不依赖 CLI 输出。

## 状态

- 适配器：`adapters/workbuddy/client.mjs`，`executor: "workbuddy"` 可选中；
- 已验证：参数、事件解析、认证失败会正确把任务转 `blocked`（不是假装成功）；
- 待验证：登录后的一次真实任务。
