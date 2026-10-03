# v1.6.0 发布准备核对

核对日期：2026-10-03。基于 v1.5.2 之后的本地提交（截至 `f394c24`）准备次版本 v1.6.0。准备阶段未推送发布 tag 或提交浏览器商店；随后用户明确要求按当前资源范围提交并推送 v1.6.0，触发 GitHub 构建。该发布决定不改变下列尚未核实的事项。

## 待解决事项

1. **自定义图片许可待确认。** 内置目录包含 1,894 张 Twemoji 和 472 张站点自定义表情（Bilibili 120、Xiaohongshu 40、Tieba 113、Lark 199）。Twemoji 已附 CC BY 4.0 全文、署名与来源；自定义图片有来源和摘要，但没有可核实的再分发许可。这是公开发行前尚未解决的许可问题，来源 URL 不构成授权。应取得适用许可／权利人授权，或经产品决策调整发行范围；本轮未擅自移除已确认要内置的图片。
2. **公开隐私页需更新。** 公开 GitHub 原始隐私文件本次返回 HTTP 200，但本地新增的表情 CDN、缓存与请求频率披露尚未推送。商店提交前须确认公开页面与新版文件一致。
3. **商店控制台材料未核实。** 未登录 Chrome Web Store 或 AMO；实际支持邮箱、隐私字段、数据使用声明与截图是否齐备不能从仓库证明。仓库已有图标及宣传图，本轮未制作或复核新版商店截图。云存档远端删除仍无前端入口，政策如实披露，提交时应填写可私下联系维护者的渠道。
4. **官方政策在线复核未完成。** Google／Mozilla 官方页面本次 DNS 解析失败；已用仓库实现及本地官方校验器检查，但不能宣称已核对在线最新政策全文。

补充核对：用户提供的 [LINUX DO 服务条款](https://linux.do/tos)已于 2026-10-03 在正常浏览器中读取。该页没有统一图片再分发许可，“您的内容”授予的是站方服务所需的权限；开头又声明条款当前“并不制约”论坛使用，不能直接以其认定插件违规。详见 [条款研究记录](./linuxdo-emoji-license-review.md)，自定义图片的许可范围仍未确认。

展示调整：README 减少重复审核提示，详细依据保留在维护者和商店提交文档中；全量图片继续内置。新增随包 `emoji/COPYRIGHT.md`，提供真实的项目 Issues 反馈渠道与核实后的处理方式，不声称已取得自定义图片授权，也不将投诉处理视为许可替代。

## 代码与包边界

- Chrome／Firefox 主机权限沿用固定服务域名；相比 v1.5.2 新增 `linuxdo-uploads.s3.ldstatic.com`，用途为表情图片。已补齐隐私政策、Chrome 权限说明和 AMO Reviewer Notes。
- 无 `cookies`、`proxy`、`webRequest`、`declarativeNetRequest`、`<all_urls>` 或远程脚本执行权限；CSP 使用 MV3 默认策略。仅 `emoji/files/*` 向 `https://linux.do/*` 开放。
- 未发现 `eval`、`new Function`、远程模块导入或遥测 SDK。规则表达式由内置解析器／求值器处理；Worker 和交互依赖本地打包。三处页面 `innerHTML` 写入固定 SVG 模板。
- Telegram、云存档、版本检查继续使用 Firefox 可选数据授权，后台再次核对；声明为 `required: ["none"]` 加 `optional`，本地 addons-linter 接受该组合。
- 本地官方 `@mdn/browser-compat-data 8.0.8` 记录数据授权支持 Firefox Desktop 140／Android 142；本项目仍只提交 Desktop 140+，Android 警告不作为已验证平台支持。
- 头像、表情缓存不随配置迁移；Telegram 凭据会随用户导出和云备份迁移，原有披露保留。自动打捞最低 10 秒，文档改为“按用户设定间隔”，不再笼统称为低频。
- 构建新增项目 `LICENSE` 和 `THIRD_PARTY_NOTICES.txt`，保存锁定生产依赖树的 34 份完整许可（包括传递和类型依赖）。Lucide 原始文件中的 Feather 许可也一并保留。Twemoji 许可和来源说明继续随包交付。
- 生产依赖 `npm audit --omit=dev`：0 个已知漏洞。跟踪文件中私钥、GitHub Token、AWS Access Key、Telegram Token 的格式扫描无命中；这是有界模式检查，不等同于完整安全审计。

## 构建、测试与产物

参考环境为 Node.js 22.20.0、npm 10.9.3，使用现有锁文件，无新增依赖。

完整测试首次运行 101 个文件、1,454 个用例，其中 1,453 个通过，1 个页面备注重建用例失败。确认是原有 DOM 观察抑制窗口丢弃页面更新，并先用同一事件轮内重建的回归稳定复现，再修复同步记录处理。受影响的内容脚本文件最终 76/76 通过，新增用例同时确认不会在标记与操作按钮之间反复更新。按精简验证约定只重跑受影响文件；其余 100 个文件沿用本次完整运行的通过结果。脚本测试 10/10 通过。

类型检查、Chrome／Firefox 构建、依赖边界／内容脚本自包含、双 ZIP 内容及版本校验、差异检查通过。Firefox lint 为 0 个错误、0 个提示、8 个已有警告（Android 最低版本及固定 SVG／React innerHTML）。发布 workflow YAML 可解析；未在远端执行 GitHub Actions。

本轮不重复大列表性能矩阵，也未重载用户已安装的扩展；已有界面验收范围见 `docs/qa/`，头像为单份本地合成 Chromium 预览。

本地候选包（尚不可视为许可已核实的正式发行包）：

| 文件 | 大小（字节） | SHA-256 |
| --- | ---: | --- |
| `packages/linuxdo-friends-v1.6.0-chrome.zip` | 7,214,280 | `f67385efa2337573b57903805af99b94ec8f273d6d19a361879e41fa6a40c049` |
| `packages/linuxdo-friends-v1.6.0-firefox.zip` | 7,092,599 | `a19c08c837c8dada22b90cebf0c972bd322cb2bf50695a3082628e65a4b257a2` |

两包 `manifest.json` 均为 1.6.0，根目录入口与最终构建内容一致；没有混入 `.omx`、`.git`、`node_modules` 或环境文件。ZIP 容器元数据可能使 CI 重新打包的摘要不同，此处摘要仅对应本次本地产物。

版权反馈文档调整后，仅同步两个资源说明文件并重新打包；未重编译未变化的运行代码。重新检查两包的全部 2,366 个表情条目及 SHA-256、许可／反馈文件与源文件一致，版本、入口、内容脚本和差异检查通过。

CI 新增依赖边界／内容脚本自包含检查，并使用 `docs/releases/vX.Y.Z.md` 作为 Release 说明。包校验同时检查版本、双浏览器 manifest、内容脚本及许可证文件；读取大于 1MB 的内容脚本时使用显式缓冲区上限，避免旧校验脚本溢出。

用户已明确要求推送 v1.6.0 tag；该操作会触发构建并自动创建公开 GitHub Release。实际构建和发布结果以 GitHub Actions 为准，本次未提交浏览器商店。Firefox ZIP 为未签名提交包，AMO 签名后才是正式可安装包。

## 政策复核入口

- Chrome MV3: https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements
- Chrome 用户数据: https://developer.chrome.com/docs/webstore/program-policies/user-data-faq
- Chrome 知识产权: https://developer.chrome.com/docs/webstore/program-policies/intellectual-property
- AMO 政策: https://extensionworkshop.com/documentation/publish/add-on-policies/
- Firefox 数据授权声明: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings
- Firefox 内置数据授权: https://mzl.la/firefox-builtin-data-consent
