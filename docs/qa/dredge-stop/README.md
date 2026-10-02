# 打捞停止与网络超时验收

日期：2026-10-02。使用同一份隔离合成配置；未重新加载或修改用户正在运行的扩展，没有发起 linux.do 请求。

后续调整：已移除普通停止成功通知，确认停止后仅更新运行状态和自动捞料开关；失败及旧页面取消能力提示保留。以下截图和检查记录保留当时的验收状态。

## 行为与界面

在 Codex 内置浏览器打开本地验收页面，使用真实 `FriendsApp`、`OptionsApp`、停止组件和 Jotai 状态订阅，模拟后台慢请求及停止确认。此检查证明界面链路，不代表真实扩展消息传输或网站网络的端到端验证；网络中断、超时和后台竞争由定向测试验证。

- 侧栏直接展示停止按钮，状态菜单展示完成数、当前用户和类型、后台请求渠道、等待时间及慢响应提示（`running.png`）。
- 点击后按钮显示“正在停止…”，确认后旋转结束、自动捞料关闭；设置页规则新建、编辑、删除及起点操作解锁（`unlocked.png`）。
- 使用现有开关重新启用，侧栏恢复下一轮倒计时（`re-enabled.png`）。
- 设置页运行提示旁同样可以停止；确认后显示“已停止打捞，自动捞料已关闭”，打捞起点保持原值（`stopped.png`）。
- 旧页面脚本不支持取消时的延迟提示与新任务隔离由组件和后台回归测试覆盖。

截图中的等待秒数由隔离进度模拟，不代表真实请求超过 30 秒仍未超时。未做生产扩展重载、Firefox 实装、多副本或大列表性能矩阵。

## 自动检查

- 一次完整 `npm test`：95 个 Vitest 文件、1,413 项测试，以及 10 项脚本测试通过（`tests.txt`）。
- 最后的旧页面取消提示修复只重跑受影响检查：前端/设置/存储 4 文件 70 项通过（`followup-tests.txt`），后台 3 项定向用例通过；未重复完整测试。
- 最终 `npm run build`：TypeScript、Chrome 和 Firefox 构建通过（`build.txt`）。保留现有 Vite 包体积提示。
- `npm run check:bundles`：双浏览器内容脚本自包含及依赖边界通过（`bundles.txt`）。
- `git diff --check` 通过。

定向回归包括：请求头或响应体挂起、页面消息无响应、通知挂起、空档停止、无规则停止、取消后不发后续请求、5 秒停止确认期限及重试、旧读取不能恢复运行状态、旧请求不能覆盖新任务、已提交内容保留和取消不推进起点。

## 实现位置

- 请求生命周期：`src/shared/activityRequest.ts`、`src/api/refreshAdapter.ts`、`src/content/contentScript.ts`。
- 后台取消与通知收尾：`src/background/serviceWorker.ts`、`src/domain/telegramNotify.ts`。
- 界面及会话隔离：`src/app/StopActivityControl.tsx`、`src/app/FriendsApp.tsx`、`src/options/OptionsSections.tsx`、`src/state/atoms.ts`、`src/state/timedActivityRefreshAtoms.ts`。
- 内部消息与状态归一化同步更新；业务配置仍为规则 v4、配置 v3，无数据迁移、依赖或权限增加。
