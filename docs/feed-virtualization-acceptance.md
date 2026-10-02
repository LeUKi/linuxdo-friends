# 佬友圈与佬有料虚拟列表验收

验收日期：2026-10-02。实现采用 TanStack Virtual 3.14.13 和现有 React Activity，阅读状态仅保留在当前界面会话中。

## 实现与回归覆盖

- 两个页面首次访问后保留，隐藏页面冻结展示输入并暂停界面副作用；自动刷新、打捞和状态同步继续由外层运行。
- 侧栏使用窗口滚动，站内面板复用既有元素滚动容器；可变高度测量、稳定动态键、水位线及底部留白共用一个列表组件。
- 以首个可见动态及偏移恢复位置；覆盖隐藏更新、插入、删除后下一条回退、32px 顶部边界、宽度失效和取消迟到恢复。
- 筛选及再次点击当前标签回顶；隐藏页面的浮层宿主 hidden/inert；焦点行保留、边界 Tab 挂载邻行、Shadow DOM 删除后焦点回退。
- 佬友圈由一次派生结果提供计数和水位线条目；佬有料使用规则 ID 索引。没有增加主配置、后台命令或数据迁移。

对应回归测试：`VirtualActivityList.test.tsx`、`activityListViewport.test.ts`、`RetainedActivityPage.test.tsx`、`FriendsApp.test.ts`、`selectors.test.ts`。

## 验收环境与方法

本地工具位于 `.omx/feed-virtual-qa/`。`baseline-source` 是本轮修改前冻结的源码副本；current 引用当前源码，两者通过 Vite 生产构建。合成数据覆盖五种动态、长摘要、内置表情、水位线、重复及已删除规则引用，两个列表分别配置 100／1,000／5,000 条数据。内存中的模拟扩展存储不接触现有扩展配置。

机器为 MacBookPro18,3、8 CPU、16GB 内存，Node 22.20.0。浏览器和视口信息随 JSON 报告记录。

- 首次进入：创建独立 iframe 至该 iframe 的列表实际就绪，包含模块加载、fixture 初始化及挂载成本；不是纯 React render 时间。
- 重复切页：点击至两个 animation frame，采样之间额外等待界面稳定；每个方向各 20 次。
- 单独记录中位数、P95、挂载卡片数和监听数量。大列表中位数下降 50% 是目标；100 条回退上限为 `max(5ms, 基线×10%)`；P95 只报告，不作为单独门槛。
- 已废弃的第一版性能计量混入父文档卡片，可能提前判定子页面就绪。其报告仍留作排障记录，但不作为最终性能依据。第二版限定 iframe 自己的文档、等待实际就绪并显式卸载；每个样本及阶段保存检查点，报告记录 `metricVersion`。

## 浏览器功能证据

Firefox 的 360px、深色、Shadow DOM 元素滚动场景已实际运行：

- 切页并在隐藏期间插入动态，锚点误差 0px。
- 删除阅读锚点后下一条回到原偏移，误差 0px。
- 连续切换 50 次，storage 监听保持 10、runtime 监听保持 2；没有新增资源请求。
- 外部标签状态更新、多次隐藏插入、当前标签回顶、筛选和两页清空验证通过。

初始证据：[生命周期结果](qa/feed-virtualization/firefox-360-lifecycle.json)、[窄屏截图](qa/feed-virtualization/firefox-360-dark.png)。截图使用 Firefox 自带截图功能保存。

Firefox window-scroll 实际窗口测试在 ResizeObserver 调度修复后通过：[window reading](qa/feed-virtualization/firefox-window-reading-report-1790941855489.json) 记录 reading restore 0px、delete survivor 0px，且未出现新的 ResizeObserver warning；[window lifecycle](qa/feed-virtualization/firefox-window-lifecycle-report-1790941923735.json) 记录 lifecycle 6 个场景全部通过。Firefox 360px 深色 Shadow DOM element-scroll 也已用最终报告固化：[inner resources](qa/feed-virtualization/firefox-inner-resource-deltas-report-1790942197650.json) 记录 reading restore 0px、delete survivor 0px、addedResources 0、addedTransferSize 0、listener delta 0；[inner lifecycle](qa/feed-virtualization/firefox-inner-lifecycle-report-1790942255732.json) 记录 lifecycle 6 个场景全部通过；最终截图为 [firefox-360-dark-final.png](qa/feed-virtualization/firefox-360-dark-final.png)。此前 `report-1790941362491.json` 的 -10px anchor 偏移、`report-1790941492117.json` 的 -5px lifecycle 偏移和 same-tab top failure 保留为已修复回归记录，不作为通过证据；其中早期 same-tab top failure 使用了错误断言，QA 后续已修正为包含 toolbar 的目标位置，这与生产代码的 ResizeObserver 调度修复是两件事。`report-1790942009152.json` 的 ResizeObserver instance 计数 +50 是 instrumentation artifact，已由 `1790942197650` 的 0 delta 纠正。该生产修复采用 TanStack 官方 requestAnimationFrame 测量调度，并合并 ancestor ResizeObserver 通知。

Firefox 原生 temporary QA copy 已完成实际检查：使用 Gecko ID `linuxdo-friends-virtual-fixture-qa@lafish.local`，runtime UUID `92b16d59-3c3d-43ba-b313-52abe8746780`，seed1000／20friends。原生 sidebar 滚动到约 492 末尾／493／494，切换到佬有料显示 1,000 条，再返回佬友圈仍回到同一区间。Firefox 也正常打开 `https://linux.do` 并关联会话 1；真实注入面板显示 QA 数据和真实内置 emoji，站内从 486–499 虚拟窗口切到佬有料 1,000 条再回来仍保持同窗口。sidebar 与站内面板阅读位置相互独立，标签状态跨两个界面同步。该 native 证据来自当前 CUA transcript 的截图和 AX 状态；未生成新的本地截图文件。Firefox 截图模式会因外点关闭站内面板，所以本地只保留既有 harness PNG。native UI 显示 Firefox 157 新版本标签；只有 harness 报告明确记录 Firefox 156，因此 native 证据不指定精确 Firefox 版本。Firefox temporary QA 已移除，临时扩展数量确认为 0。

Chrome 原生 QA copy 已完成 finalRO 实际侧栏检查：QA refresh 修复验收副本身份生成后，通过加载未打包目录重新启用固定 ID `icdjcdbfgkpkofofgdjddobkaphdeoml` 的最终包；该修复只影响 ignored QA-only 副本身份，不改生产代码，也不记录错误 key 内容。从 QA seed 按钮写入 1,000 条动态和 20 个朋友，并从同一 seed 页面按钮打开真实 Chrome side panel。真实 sidebar 从虚拟窗口 546–559 切到佬有料显示 1,000 条，再返回佬友圈仍回到同窗口；截图中可见 552／553／554，真实内置 emoji 正常。该 native 证据来自当前 CUA transcript 的 AX 与截图；未生成新的本地截图文件。Chrome 真实站点检查因同配置中已有生产扩展，为避免注入冲突暂不操作。

早期 Firefox 运行曾报告 `ResizeObserver loop completed with undelivered notifications` 且无堆栈；后续 window-scroll 修复后的 `1790941855489` 未复现该 warning。

## 自动检查

最终全量测试为本轮最新全量证据：87 个 Vitest 文件、1,343 项测试通过；10 项 Node TAP 检查通过。此前的定向集合仍保留为中间修复证据，最终结论以 `finalRO` 全量检查为准。

最新命令日志使用时间戳前缀 `.omx/feed-virtual-qa/final-20261002T-finalRO-*`，覆盖了 ResizeObserver 调度修复后的最终源码。更早的 `111541Z` 保留为 retained callback 修复后的证据。

| 检查 | 日志 | 结果 |
| --- | --- | --- |
| 全量测试 | `final-20261002T-finalRO-01-npm-test.log` | 87 个 Vitest 文件、1,343 项测试通过；10 项 Node TAP 检查通过 |
| TypeScript | `final-20261002T-finalRO-02-typecheck.log` | 通过 |
| Chrome／Firefox 构建 | `final-20261002T-finalRO-03-build.log` | 通过；仍有大于 500kB chunk 提示 |
| 依赖与打包边界 | `final-20261002T-finalRO-04-check-bundles.log` | 通过；TanStack 仅前台，CodeMirror／dnd-kit 仅设置页，内容脚本 `virtualStylesInline: true` |
| Firefox lint | `final-20261002T-finalRO-05-firefox-lint.log` | exit 0；0 errors、0 notices、8 warnings |
| git diff --check | `final-20261002T-finalRO-06-diff-check.log` | 通过 |
| QA extension copy refresh | `final-20261002T-finalRO-07-qa-copy-refresh.log` | Chrome／Firefox QA manifest、seed files、content-script 虚拟列表 CSS 和 1000 条 fixture 计数通过；Firefox QA copy 可加载最终 RO payload |

`check:bundles` 现在会在内容脚本包含虚拟列表前端代码时，要求同时内联 `.virtual-activity-list`、`.virtual-activity-spacer`、`.virtual-activity-row` 三组 CSS 规则。该检查用于防止组件直接导入 CSS 后被 content build 丢弃的集成回归。

Firefox lint 警告为已有动态 `innerHTML` 检查和 Android 最低版本对 `data_collection_permissions` 的支持提示；构建另有大于 500kB chunk 提示。没有将这些警告写作零警告。

## 性能采样状态

性能全矩阵已完成，`qa/feed-virtualization/performance/full-matrix-summary-latest.json`／`qa/feed-virtualization/performance/full-matrix-summary-latest.md` 记录 `status: complete`，9 个门槛全部通过。最终生成时间为 `2026-10-02T12:03:55.178Z`。采样环境可比：Firefox 156、1280px、inner scroll、light theme、非 Shadow DOM，metric version 2。100／1,000 条使用单次 20 样本；5,000 条 warm 因 earlier 5000 warm OOM partial 已废弃，baseline 与 current 都改为 4×5 独立 warm batch 合并为 20 样本；5,000 条 cold 仍使用 20 样本 checkpoint。window-scroll 是功能证据，不混入这组性能对比。

### Warm 切页性能

| Size | Metric | Current median ms | Baseline median ms | Median improvement | Current p95 ms | Baseline p95 ms | P95 improvement |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | warm.feed | 23 | 111 | 79.28% | 29 | 134 | 78.36% |
| 100 | warm.finds | 23 | 119 | 80.67% | 41 | 146 | 71.92% |
| 1000 | warm.feed | 28 | 1062 | 97.36% | 49 | 2344 | 97.91% |
| 1000 | warm.finds | 28 | 1200 | 97.67% | 51 | 1911 | 97.33% |
| 5000 | warm.feed | 37 | 6299 | 99.41% | 74 | 9028 | 99.18% |
| 5000 | warm.finds | 30 | 6588 | 99.54% | 35 | 10969 | 99.68% |

### 挂载 DOM 数量

| Size | Current max cards | Baseline max cards | Current <= 80 |
| --- | ---: | ---: | --- |
| 100 | 17 | 100 | yes |
| 1000 | 17 | 1000 | yes |
| 5000 | 17 | 5000 | yes |

### 通过门槛

- PASS: 100 warm.feed warm median regression <= max(5ms, 10% baseline)
- PASS: 100 warm.finds warm median regression <= max(5ms, 10% baseline)
- PASS: 100 max mounted <= 80
- PASS: 1000 warm.feed warm median reduction >= 50%
- PASS: 1000 warm.finds warm median reduction >= 50%
- PASS: 1000 max mounted <= 80
- PASS: 5000 warm.feed warm median reduction >= 50%
- PASS: 5000 warm.finds warm median reduction >= 50%
- PASS: 5000 max mounted <= 80

P95 只报告，不作为通过门槛。5,000 条 baseline/current warm 的 earlier OOM partial 均已废弃；本表只使用 `full-matrix-summary-latest` 汇总的 metric v2 source reports。

## 验收矩阵

| 表面 | 场景 | 当前证据 | 状态 |
| --- | --- | --- | --- |
| Firefox QA harness | 360px、深色、Shadow DOM、元素滚动；window-scroll 实际窗口 | window-scroll 0px/0px 且无新 RO warning，lifecycle 6/6；inner resources 0px/0px、addedResources 0、listener delta 0，inner lifecycle 6/6；见最终 JSON 和截图 | 已有功能证据 |
| React Activity 保留页 | 隐藏页冻结输入、浮层 host hidden/inert、恢复后刷新最新 children | `RetainedActivityPage.test.tsx` 和定向测试通过 | 已自动覆盖 |
| 虚拟列表控制器 | 顶部边界、anchor 删除回退、水位线排除、宽度变化重测、取消回顶 | `activityListViewport.test.ts` 和定向测试通过 | 已自动覆盖 |
| 虚拟列表 React 集成 | 隐藏 Activity restore、外部隐藏 restore、用户 wheel 取消 restore、ShadowRoot 删除焦点、Tab 全量边界遍历 | `VirtualActivityList.test.tsx` 和定向测试通过 | 已自动覆盖 |
| FriendsApp 派生与 selectors | feed/finds 数据派生、规则索引和 selectors 约束 | `FriendsApp.test.ts`、`selectors.test.ts` 和定向测试通过 | 已自动覆盖 |
| Chrome 原生 unpacked QA copy | 独立 ID、独立 storage、seed 1000 条、真实 side panel 按钮 | QA-only 验收副本身份修复后重新启用固定 ID `icdjcdbfgkpkofofgdjddobkaphdeoml` 最终包；seed1000／20friends；真实 sidebar 从虚拟窗口 546–559 切 finds 1000 再返回同窗口，截图可见 552／553／554；真实内置 emoji 正常；证据在 CUA transcript AX/截图；Chrome 真实站点因同配置已有生产扩展，避免注入冲突暂不操作 | 已有 Chrome finalRO 原生侧栏证据 |
| Firefox 原生 temporary QA copy | 独立 Gecko ID、独立 storage、seed 1000 条、真实 sidebar 按钮；真实 linux.do 注入面板 | Gecko ID `linuxdo-friends-virtual-fixture-qa@lafish.local`、runtime UUID `92b16d59-3c3d-43ba-b313-52abe8746780`；seed1000／20friends；sidebar 约 492 末尾／493／494 切 finds 1000 再返回同一区间；`https://linux.do` 会话 1 的真实注入面板显示 QA 数据和真实内置 emoji，486–499 切 finds 1000 再回来仍同窗口；sidebar 与站内阅读位置独立，标签状态同步；证据在 CUA transcript 截图/AX | 已有 Firefox native 功能证据 |
| 性能 baseline/current 对比 | 100／1,000／5,000 条 cold/warm；可比 inner/light/window viewport 环境 | `docs/qa/feed-virtualization/performance/full-matrix-summary-latest.(json|md)`：status complete，9 个门槛全部通过；最终 current warm medians 为 23/23ms、28/28ms、37/30ms，current max cards 17；5,000 warm baseline/current 均采用 4×5 batch，OOM partial 已废弃；window-scroll 另作功能证据 | 已有完整性能证据 |
| 包装后内容脚本样式 | 虚拟列表 CSS 真实进入 content-script，而不是只有 className 字符串 | `check:bundles` 输出 `virtualStylesInline: true` | 已自动覆盖 |

## 待补齐的验收证据

Firefox native sidebar、Firefox 真实 linux.do 注入面板和 Chrome finalRO 原生 sidebar 都已有当前 CUA transcript 截图/AX 证据，但没有新增本地截图文件；本地截图仍只有既有 harness PNG。Firefox temporary QA 已移除，临时扩展数量确认为 0。Chrome 本轮两个 QA ID `icdjcdbfgkpkofofgdjddobkaphdeoml`、`apcpagpgikjpnokahehfecebhcnoillf` 均已在管理页切换为 off 并经 AX 确认；仅停用并保留 fixture 方便复查，生产 `cpagb...` 和其它此前 QA 扩展未动。Chrome 真实站点因同配置已有生产扩展，避免注入冲突暂不操作。

仍未验证：完整浏览器 × 主题 × 缩放组合；原生键盘从头到末全遍历（单测已覆盖 60 行边界 Tab 挂载邻行）；下载 Blob 高压（fixture 只包含内置图片 `live0`）；Chrome 真实站点注入。
