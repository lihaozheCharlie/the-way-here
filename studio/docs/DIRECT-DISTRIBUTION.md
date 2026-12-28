# macOS 官网分发

`desktop:package` 只生成本机测试包，不可当作官网正式包。

## 客户端内自动更新（0.1.7 起）

新客户端启动后、激活时及每十五分钟检查版本。侧栏偏好设置右侧提供下载按钮，点击后在应用内显示进度，校验完成且当前工作安全后自动重启安装。录音、未保存内容、正在写入的请求及任一知识库的任务未完成时会等待，失败提供重试。0.1.6 及更早客户端需手动安装支持此机制的版本一次。

发布仍使用 `desktop:ship`，现同时生成 DMG 与 ZIP。ZIP 来自同一签名、公证并附票据的应用，并单独进行启动验收；两个格式均通过后才记录 `autoUpdateVerified`。GitHub 发布增加 ZIP 和 `latest-mac.yml`，继续提供旧客户端可读的 `update.json`，固定更新地址不变。ZIP 下载锁定检查时的版本，发布前核对全部托管资产摘要。

组件测试覆盖显式下载、进度、摘要篡改、重试、退出清理、跨窗口准备和跨知识库任务保护；匿名浏览器验收覆盖中英文按钮及保存准备。类型检查、671 项测试及构建通过，独立界面复核的失败反馈和英文空间问题均已解决。

`verify-native-update.mjs` 已用独立 Bundle ID、两份临时 Developer ID 签名应用与匿名资料目录，实测生产 UpdateChecker/安装适配器、真实 electron-updater/Squirrel.Mac 下载、原地替换、自动重启和草稿保留。测试仅将网络传输指向本机夹具，保持版本及摘要校验；没有发布虚构版本或访问真实资料。所有测试应用、进程、端口、资料及缓存均清理，结果位于 `.runtime/update-ui/native-upgrade.json`。本轮使用既有签名应用模板与工作区中的更新组件；正式发布还会对当版新包执行 `--require-bundled-updater`，要求自动更新依赖确实随包分发，并通过同一替换验收，成功后才写 `autoUpdateVerified`。

### 官网同步验证（2026-10-28）

0.1.7 的官网下载页、使用帮助及更新隐私说明已通过 Sites 第 12 版部署，源码提交 `38760457e1e29ddd2c9524a67e6bcb386c2e44ef`，部署 ID `appgdep_6ae164078df081919f417dd8015d1c50`，状态 succeeded。页面显示 0.1.7 / Apple Silicon / macOS 13.0+ / 231 MB，按钮指向本次已公证并完整下载校验的 DMG。帮助说明应用内下载与自动安装，并提示旧版手动安装一次；其他托管页面内容不变。

原地址 `https://the-way-here-support.finedeer64.chatgpt.site/download/` 实测自动转到当前标准地址 `https://the-way-here-support.charlielii.chatgpt.site/download/`，两者均成功返回 0.1.7 与正确下载链接。今后将官网下载页同步作为每次客户端发布的必要步骤。类型检查、671 项测试及构建通过，临时预览与安装测试已退出，5213 端口已释放。

## 0.1.8 发布验收（2026-10-28）

本版修复三项问题：用户选择的目录、语言、通知、界面和窗口偏好独立持久化，升级补缺失字段并保留已有选择；跨天草稿首次生成日记使用最终保存时的本地日期，补充既有日记保留原日期；标题在 Enter 或失焦时提交，停顿、移动光标和输入法组合输入不再触发自动退出编辑。配置清单及边界见 `USER-PREFERENCES.md`。本轮未改动用户现有配置或私人笔记。

679 项测试、类型检查、构建和标题浏览器回归通过。用户恢复既有 `twh-direct` 后，应用公证 `ac7cced2-771e-4f1c-8bbd-3c55d7c8f768`、DMG 公证 `972a43b5-c65d-418b-86b3-b4f5c4308595` 均为 Accepted，签名、票据和 Gatekeeper 验证通过。最终 DMG、ZIP 真实安装启动、打包应用配置重启保留，以及真实 Squirrel.Mac 替换后偏好与草稿保留均通过。

DMG 为 230529744 字节，SHA-256 `b37e43285f5adf179761a3a731ffe10b00ce897652622b6772fe7da875fe6c81`；ZIP 为 237094305 字节。正式 `release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true。正式发布验收已取代早期未公证预检记录。

0.1.8 已在 GitHub 正式公开，草稿中的 DMG、ZIP、更新信息及校验文件大小与 SHA-256 全部匹配后才切换 latest。GitHub CLI 多文件上传遇到 HTTP 408，本轮通过官方 REST 接口逐个传输并复用已验证资产；上传直连与 HTTP/2 流式方式完成，不更改系统代理。凭据仅从既有登录读取到内存并通过 stdin 交给 curl，不写入文件或日志。公开 DMG 已完整下载并校验通过，下载文件的真实安装启动、界面与更新桥接验收通过。公开 ZIP 的完整下载大小与 SHA-512 也已匹配。客户端更新 feed、原生 feed 与安装器元数据一致：当前版检查为 current，模拟旧版检查为 available，并指向本次版本固定文件。结果见 `.runtime/direct/public-verification-0.1.8.json`。发布下载工具支持保留断点并续传，完整文件仍强制检查大小和摘要，篡改及超长文件拒绝用例通过。

Sites 第 13 版已部署成功，源码提交 `1bbb9cbe4add4b1193d4517e39e9c36f8ecc4a37`，部署 ID `appgdep_6ae1ab0b4e0c81918625f3becf857de0`。新旧两个 `/download/` 地址均返回 200、显示 0.1.8、正确 DMG 链接及同版更新说明；旧地址跳转到当前 charlielii 标准地址。六个其他托管文件摘要保持不变。网站临时预览已停止，49469 端口释放；本次发布及安装测试进程、临时挂载均已清理。

## 用户长期授权与常用入口

### 0.1.7 发布验证（2026-10-28）

2026-10-28 在已授权发布的正常钥匙串访问环境中，原 `twh-direct` 配置验证成功，无需重建凭据；先前受限预检的“未找到”不能据此断言凭据已删除。0.1.7 合并客户端内自动更新与长语音逐句累计修复，已完成正式构建、公证、DMG 与 ZIP 真实安装启动验收，以及随包更新组件的真实替换、重启与匿名草稿保留验收。

语音修复使用四段既有录音在本机设备端实速重放，未上传录音，也未将私人音频或转写加入仓库：37.8 秒录音旧结果 47 字、修复后 82 字；315.4 秒录音旧结果 454 字、修复后 1146 字且完整保留 15139200 帧；42.1 秒及 31.8 秒录音额外测试暂停、继续及停止重识别，结果分别 126 字、77 字，全部音频帧保留，无识别中断警告。这是本次已复现故障的回归结果，不是识别准确率或所有环境完整性的保证。类型检查、671 项测试、前后端构建和原生构建均通过。

正式发布：https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.7 。DMG 为 230528390 字节，SHA-256 `8a5a823e1488d885576bb42df5b613133d6d171d616d7c9771ed1a43f51814d2`；自动更新 ZIP 为 237090542 字节。应用公证 ID `b0033596-b783-453a-82bb-89599b1b0d50`、DMG 公证 ID `dbcb6868-7188-4319-a04d-20baf31d7bf7`，均为 Accepted。GitHub 草稿的全部资产大小与摘要验证后公开，固定 latest 更新信息已切换 0.1.7。公开 DMG 的 SHA-256、ZIP 的 SHA-512 与完整下载大小均再次匹配，当前版检查为 current、模拟旧版检查为 available，原生更新 feed 与安装器元数据一致；结果保存在 `.runtime/direct/public-verification-0.1.7.json`。0.1.6 及更早版本需手动安装这一次，以后可使用应用内下载和自动安装。测试助手、安装实例、更新夹具服务、进程和临时挂载均已清理，没有覆盖或重启用户正在使用的应用。

用户在 2026-10-27 明确允许当前 0.1.6 构建包提交 Apple 公证，并授权今后频繁要求推送本软件更新时自动执行完整常规发布流程。收到更新发布请求后，沿用 `studio/AGENTS.md` 的授权范围，无需反复询问 Apple 公证或 GitHub 发布许可；不自动发起无用户请求的发布，不更改平台审批设置。

常规顺序：检查当前公开版本 → 递增 `apps/desktop/package.json` 版本号 → 准备中英文说明 → `pnpm typecheck`、`pnpm test`、`pnpm build` → 使用现有 `twh-direct` 钥匙串 profile 执行下文 `desktop:ship` → 核验最新公开 feed、版本、下载大小及 SHA-256。签名、公证和最终 DMG 隔离安装验收由发布脚本串联；GitHub 上传只包含签名安装包、校验和及更新 feed。每次发布必须同步官网的版本、下载按钮及相关帮助说明，完成下文 `desktop:site` 官网发布，并记录成功结果；客户端 feed 切换和官网部署都完成才结束发布。所有测试进程和临时挂载必须清理，不替用户重启或覆盖正在使用的应用。

## 当前准备

`pnpm desktop:release:prepare` 生成 `.runtime/direct/builder.yml` 和公开运营信息，不签名、不上传。`pnpm desktop:release:check` 核验本机 Developer ID Application 身份与钥匙串公证凭据。没有对应私钥、没有公证凭据或苹果拒绝公证时必须停止，不能退回未签名发布。若受限环境报告找不到既有 profile，先通过已授权发布流程验证钥匙串访问，再判断是否真的缺失；不要仅凭受限预检结果要求用户重新配置。

需要账号持有人在 Apple Developer 的 Certificates 中创建 **Developer ID Application**，不是 Mac App Distribution 或 Developer ID Installer。证书必须与本机 CSR 私钥配对。不要将私钥或密码提交到仓库。

公证使用 `xcrun notarytool store-credentials <profile>` 的交互入口，由账号持有人输入账号、Team ID 与 App 专用密码，凭据保存在系统钥匙串；不要把密码发到聊天或写进命令历史。之后设置 `APPLE_KEYCHAIN_PROFILE` 为该 profile 名称。存在多张 Developer ID 证书时用 `TWH_DEVELOPER_ID` 选择。

## 构建与验证

在 `studio/` 执行：

```bash
pnpm desktop:release:prepare
APPLE_KEYCHAIN_PROFILE=twh-direct pnpm desktop:release:check
APPLE_KEYCHAIN_PROFILE=twh-direct pnpm desktop:release
```

构建沿用匿名 demo、原生语音/照片组件、Python 与知识工具打包；不收录私人库。Codex 使用用户本机安装的程序，应用不随包分发。前端第三方许可证随包保存。运行时准备默认免代理直连：随包 Node 优先复用本机跨目录共享缓存（`~/Library/Caches/the-way-here/node`），缺失时按清华源 → npmmirror → 官方源依次拉取并仍严格核对固定 SHA-256；随包 Python 已安装则跳过联网，PyYAML 优先 `--offline` 缓存并回退清华 PyPI；Electron 二进制默认补上 npmmirror 镜像。打包前也会检查 `@electron/osx-sign` 补丁是否生效，避免签名前静默失效。

正式配置强制 Developer ID 签名、Hardened Runtime 与苹果公证。electron-builder 先公证并附票据到应用，再生成 DMG；脚本核验应用签名、票据及 Gatekeeper，再单独公证 DMG、附票据、核验 Gatekeeper，最后生成 `release.json` 与 `SHA256SUMS.txt`。所有产物位于忽略提交的 `.runtime/direct/`。仅生成配置不代表公证成功；以苹果 Accepted 回执、票据及 Gatekeeper 实测为准。

electron-builder 固定依赖的 `@electron/osx-sign` 1.3.3 在签名前遍历应用包时用 `stat`，会跟进目录符号链接。服务端依赖按「内容目录加链接」打包，依赖关系一密，同一目录就沿不同路径被重复遍历几十万次，签名阶段必然以 `EMFILE` 中断（0.1.13 首次构建即如此，与句柄上限无关）。上游 2.7.2 已改为 `lstat`，但 electron-builder 不使用 2.x，所以仓库用 `patches/@electron__osx-sign@1.3.3.patch` 带回这一行修正（`pnpm-workspace.yaml` 的 `patchedDependencies`），应用包内的布局不变。修正后遍历只经过真实文件，一秒多完成；它仍会并发打开包内全部文件，shell 的句柄软限制需高于包内文件数（`ulimit -n 65536` 足够）。

首次发布还需从浏览器下载到一台没有开发环境的 Mac 验证安装、启动、麦克风、照片授权、AI 连接、退出清理与资料备份。当前产物仅面向构建机架构；不能把 Apple Silicon 包称为 Intel 或通用版。系统要求须以最终包 Info.plist 与所含原生组件的实际要求为准。

## 网页与文件托管

准备页沿用现有支持网站。先运行 `node scripts/prepare-direct-site.mjs` 可生成未开放下载的预览到 `.runtime/direct-site/dist/`。安装包通过验证前不能声称可以下载或已经公证。

将最终 DMG 原样上传到公开 HTTPS 文件托管。确认托管支持安装包大小和中国大陆访问；GitHub Release 可作为候选，但本地仓库及其中的私人资料不能因此公开。

设置 `TWH_DOWNLOAD_URL` 为安装包 HTTPS 地址，再运行 `node scripts/prepare-direct-site.mjs`：它核对本地哈希、公证票据和 Gatekeeper，并下载线上文件核验相同哈希、真实安装启动后才生成下载按钮。不要把 DMG 放进官网分支。

### 官网发布（`desktop:site`，0.1.13 起；0.1.14 起免代理直连）

官网托管在本仓库的 GitHub Pages，地址 `https://lihaozhecharlie.github.io/the-way-here/download/`，来源是 `gh-pages` 分支。分支里只有生成的三个页面、客户端更新用的 `download/update.json` 与 `download/update/mac-v<版本>/latest-mac.yml`、根目录的跳转页和 `.nojekyll`，用的是发布本身的 GitHub 登录，不依赖其他应用的站点工具。`pnpm desktop:publish` 逐资产带重试上传并跳过草稿里已通过摘要校验的文件；随后运行 `pnpm desktop:site`（`desktop:ship` 已包含），脚本依次：

1. 通过 `api.github.com` 核对当前版本已公开的 Release 与 DMG 资产（大小、公开下载地址、GitHub 服务端计算的完整 SHA-256 与本地已公证 `release.json` 一致），ZIP 资产同样核对服务端 SHA-256 与本地文件；再用 `prepare-direct-site.mjs` 对公开资产 URL 发起匿名首尾 64 KB Range 探测（校验 `HTTP 206`、完整 `Content-Range` 与首尾字节一致，含 DMG 尾部 UDIF 结构），ZIP 的探测走客户端使用的 GitHub API 资产地址，然后生成页面与两份更新文件；如需全量回下并重跑安装启动，可显式设 `TWH_VERIFY_FULL_DOWNLOAD=1`。
2. 直接通过 GitHub Git Data API（blobs → tree → commit → 非强推快进更新 ref）续写 `gh-pages` 历史，不依赖 SSH 代理配置或 `github.com` 网页推送；提交前核对生成目录比 `docs/direct-download/site/` 恰好多出 `update.json` 与当前版本的 `latest-mac.yml`、下载页写的是当前版本、客户端读取更新清单的地址与这里发布的地址一致。
3. 仓库尚未开启 Pages 时，用同一次 GitHub 登录把来源设为 `gh-pages` 分支；已开启但来源分支或地址与预期不符则报错。
4. 等 GitHub 报告本次提交构建成功，再逐个下载公开地址上的文件与本地比对摘要；不一致就等待重试，超时即失败。上一版的 `update.json` 可能还在官网缓存里（最长 10 分钟），两个更新文件单独计时等待，不挤占页面的核验时限。

以上 `desktop:release`、`desktop:publish`、`desktop:site` 三步默认均无需设置代理环境变量即可在大陆网络直连完成；若所在网络要求统一代理或显式全量回下，仍可按需设置 `HTTPS_PROXY`（本机代理端口会变动，可用 `scutil --proxy | awk '/HTTPSPort/ {print $3}'` 读取）。结果记录在 `.runtime/direct-site/publish.json`。

### 检查更新与下载不再依赖 github.com（0.1.17 起）

原因：客户端检查更新和下载安装包原先都从 `github.com` 出发，而该域名在大陆直连时时通时断（2026-12-09、12-14、12-20 三次发版回验直连都超时，当晚复测又恢复），不翻墙时设置页只显示「暂时无法检查更新」。应用走系统代理，开着代理则正常。真正存放内容的三个域名——官网所在的 `lihaozhecharlie.github.io`、`api.github.com`、发布文件服务器 `release-assets.githubusercontent.com`——每次直连都可达。

客户端（`apps/desktop/src/updates.mjs`、`update-installer.mjs`）：

1. 检查：先读 `https://lihaozhecharlie.github.io/the-way-here/download/update.json`，读不到或不合法再读 GitHub Release 的固定地址，每处 15 秒超时。官网缓存最长 10 分钟，新版本可能晚几分钟出现。
2. 清单：先读 `…/download/update/mac-v<版本>/latest-mac.yml`，取不到再读 Release 里的同版本清单。
3. 下载：官网清单的条目是不带路径的 ZIP 文件名，另带该 ZIP 的 GitHub API 资产地址 `assetApiUrl`。传输时把下载地址换成它，并带 `Accept: application/octet-stream`（API 只有收到这个请求头才以 302 指向文件服务器，否则返回 JSON）。文件名、大小、SHA-512 与 `update.json` 逐项核对，更新库下载后再校验 SHA-512，Squirrel.Mac 替换前验证签名。Release 里的清单与 `update.json` 保持原格式，0.1.16 及更早客户端继续按原路径使用；它们要再翻墙更新这一次，或手动安装。

发布：`prepare-direct-site.mjs` 先确认本地 ZIP 的 SHA-512 与 `release.json` 一致，再对 API 资产地址做匿名首尾 64 KB 探测，然后把 Release 的 `latest-mac.yml` 改写成官网版（`prepare-update-feed.mjs` 的 `siteUpdateManifest`），与 `update.json` 一起放进生成目录，随页面发布并读回核验。

已知限制：

- GitHub Pages 不支持 HTTP 跳转（没有 `_redirects`），安装包不能放在官网上，只能经 API 地址取 Release 里的文件。
- 发布文件服务器在部分大陆网络直连时被限速：2026-12-20 晚实测单连接 16–50 KB/s，8 个连接并行合计约 250 KB/s，经本机代理 23 MB/s。不翻墙能发现并下载更新，但 283 MB 的安装包会下载很久；要快只能另加国内镜像。
- 匿名 API 对同一出口 IP 每小时限 60 次，一次更新占 1 次。
- 官网的「下载 Mac 版」按钮仍指向 `github.com`：浏览器发不出上述请求头，走不了同一条路。

2026-12-20 改动当天已验证：17 项更新相关单测通过；用 0.1.16 的真实产物生成官网文件，经 API 地址探测到的首尾字节与已验证 ZIP 一致；`publish-site.mjs` 用假的 `gh` 与站点读回完整空跑通过；真实 Electron 中检查、清单、下载、SHA-512 校验到「就绪」全程通过（完整下载经本机代理，直连另取 64 KB 逐字节比对）；用 0.1.16 的已签名构建完成真实 Squirrel.Mac 替换与重启。0.1.17 发布时在真实官网上补验：两份更新文件随 `desktop:site` 发布并读回一致；产品代码以直连运行时只用官网地址就发现 0.1.17，全程没有访问 `github.com`，经 API 地址取回的安装包首尾字节与已验证文件一致，详见下文 0.1.17 发布验收。

原 ChatGPT Sites 地址（`the-way-here-support.charlielii.chatgpt.site` 与跳转到它的 `the-way-here-support.finedeer64.chatgpt.site`）的 `/download/` 三页已于 2026-12-08 改为跳转到本站对应页面，站内其他文件未动。0.1.12 及更早客户端内置的隐私与支持链接因此仍能到达当前内容；0.1.13 起的客户端直接使用本站地址。

官网版隐私与支持说明位于 `docs/direct-download/site/`：外部 Codex 使用用户自己的程序和配置，可能影响接收方；官网版用户数据位于 Electron 的应用支持目录；更新由用户回官网下载安装。发布时将这三页一同部署。正式构建的 `TWH_PRIVACY_URL` 与 `TWH_SUPPORT_URL` 必须指向最终官网版页面；默认地址取自 `scripts/site-address.mjs`，iPhone 设置页的链接与之保持一致。

## 已发布版本：2026-10-27

- 官网下载页：https://the-way-here-support.finedeer64.chatgpt.site/download/
- 正式文件：https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.2
- 版本 0.1.2；Apple Silicon；macOS 13.0 或更新版本；安装包 1,268,282,472 字节。
- SHA-256：`aeab801ceef0fedc1007db0a0a01754a29e941f80d7e68c9abaca0af95b49ccb`。

Developer ID Application（G2）证书已安装，并验证与本机 CSR 私钥匹配。经用户明确授权创建的公证专用凭据仅存于系统钥匙串，profile 为 `twh-direct`；未改动主密码或原有 LLM Space 凭据。私钥文件位于忽略提交的 `.runtime/direct-signing/`，权限为 600，不可上传。

本次从已签名应用继续完成公证：应用 ZIP 与最终 DMG 均取得苹果 Accepted 回执，应用与 DMG 已附离线票据。对 DMG 实际只读挂载后，包内应用也通过深层严格签名、stapler 与 Gatekeeper 校验；临时磁盘已卸载。回执保存在 `.runtime/direct/app-notarization-result.json` 与 `dmg-notarization.json`，最终 manifest 为 `release.json`，校验文件为 `SHA256SUMS.txt`。

GitHub 托管端大小、SHA-256 与本机文件一致；经公开下载地址完整读取后，哈希再次匹配。官网下载按钮、版本、架构和系统要求已通过 Sites 第 6 版部署，源码提交为 `8fc4b0af371de70ff602f72b1a7c809110f9b6a5`。官网版帮助及隐私页在 `/download/` 下，商店版原有链接保持可用。当前机器下载校验需要使用现有代理，可运行 `node --use-env-proxy scripts/prepare-direct-site.mjs`，不关闭 TLS 校验。

`pnpm typecheck`、`pnpm test`、`pnpm build` 已通过，测试合计 659 项；发布脚本语法检查和实际公证、打包、签名与哈希验证已通过。尚未完成另一台无开发环境 Mac 的全功能验收，不能把公证或本机验证视为所有设备上的功能验收。官网版暂未提供自动更新。

参考：[苹果分发对比](https://developer.apple.com/macos/distribution/)、[Developer ID](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)、[electron-builder v26 公证](https://www.electron.build/v26/docs/notarization/)。

## 0.1.3 轻量语音构建

移除 Whisper large-v3、Silero VAD、CLI、模型准备脚本与桌面重转写包装层。macOS 原生助手负责中文设备端识别：实时预览、45 秒分段保存、停止后按分段请求标点、失败文字保留、60 秒分段超时和取消。系统资源不可用时明确提示，不上传录音。语音授权成为开始录音的前置条件。

构建机中文设备端识别能力与可用性检查为 true。原生组件编译通过，安装包资源检查确认不含 Whisper/VAD；`pnpm typecheck`、`pnpm test`、`pnpm build` 通过，共 657 项测试。首次与打包并行时，一个演示英文扫描用例触发 5 秒超时；完整重跑通过。没有真实录音对照或另一台 Mac 的验收结果，不能声称准确率提高。

正式产物：`The-Way-Here-0.1.3-arm64.dmg`，229,951,286 字节（约 230 MB），较 0.1.2 的 1,268,282,472 字节减少约 82%。SHA-256 为 `70680824e15407730f8f179746e81ccfb40f9cdd844e96d20f1d25d33dd46081`。应用公证回执为 `.runtime/direct/app-notarization-0.1.3.json`，DMG 公证 ID 为 `002c9f73-03d7-46e2-a178-52bcd1b0b848`，结果 Accepted；均已附票据并通过 Gatekeeper。只读挂载最终 DMG 后，包内应用也通过严格签名、公证票据和 Gatekeeper 检查，临时磁盘已卸载。

0.1.3 已发布到 https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.3 。GitHub 资产大小、SHA-256 和公开完整下载校验均匹配。官网下载页已通过 Sites 第 7 版成功部署，源码提交 `8b91e7a82a6ff5c61d4ac895a3d96c9c458da63e`，下载按钮显示 0.1.3 / 230 MB；帮助与隐私说明同步更新。原商店版路径保留。官网地址仍为 https://the-way-here-support.finedeer64.chatgpt.site/download/ 。本次构建、公证及测试进程均已结束，验证磁盘未遗留挂载。

## 自动检查、点击下载（0.1.4 起）

固定检查地址：`https://github.com/lihaozheCharlie/the-way-here/releases/latest/download/update.json`。它随最新正式发布切换，不需要修改已安装客户端或为每次更新重新配置地址。仅下载用户点击的安装包；退出后手动替换安装。0.1.3 及更早客户端须手动安装一次 0.1.4。0.1.17 起客户端先读官网上的同一份 `update.json`，见上文「检查更新与下载不再依赖 github.com」。

以后开发完成，先递增 `apps/desktop/package.json` 的版本号，准备中英文纯文本说明（每种最多 4000 字符），运行：

```bash
APPLE_KEYCHAIN_PROFILE=twh-direct \
TWH_RELEASE_NOTES_ZH=.runtime/release-notes-zh.txt \
TWH_RELEASE_NOTES_EN=.runtime/release-notes-en.txt \
pnpm desktop:ship
```

`desktop:ship` 依次构建签名公证、生成更新信息、上传 GitHub 草稿、核对托管大小及 SHA-256，公开并更新 latest，最后运行 `desktop:site` 发布官网。安装包已准备时可单独运行 `pnpm desktop:publish`，只差官网时可单独运行 `pnpm desktop:site`；需保持同样的说明文件环境变量。仓库和钥匙串需提前登录，脚本不保存密码。网络或权限错误会停止；已公开版本拒绝覆盖，先增版再发布。

更新信息只对当前已构建的架构提供下载，目前是 Apple Silicon。主进程校验稳定版号、架构、macOS 要求与仓库地址；网络失败不打断应用，在设置里重试。官网下载页的版本显示和固定版本按钮由 `desktop:site` 更新；可随时从 GitHub latest 查看最新发布。客户端检查更新不依赖官网页面是否刷新。

### 0.1.4 发布验证（2026-10-27）

正式包为 229,956,044 字节（约 230 MB），Apple Silicon，macOS 13.0+；SHA-256 为 `780b15bb656baa32458a42d53da2059b5bf59eb236b496fc7ff8470de9cddddf`。应用与 DMG 均已公证并附票据；DMG 公证 ID 为 `90a7fb4f-1070-4be0-816f-d21231caabfd`，Accepted。最终只读挂载后的内部应用通过严格签名、票据和 Gatekeeper，临时磁盘已卸载。

`pnpm typecheck`、`pnpm test`、`pnpm build` 通过，共 664 项测试；新增隐私与更新文案的 7 项语言检查通过。匿名浏览器验证覆盖检查中、已是最新、断网重试、不兼容、自动提示、仅点击下载、忽略与中英文说明；纯文本说明不会作为 HTML 执行。独立只读审查未发现范围内的实质缺陷。

`pnpm desktop:publish` 已实际运行，核对 GitHub 草稿安装包与更新 feed 摘要后公开 mac-v0.1.4。固定 latest-release/update.json 已实测：当前检查器返回 current，模拟旧版检查器返回 available 且指向本次公证文件；公开完整 DMG 下载哈希匹配。

官网下载、支持及隐私说明经 Sites 第 8 版部署成功，提交为 `abe9edc3451a8a0747c6a4a3197faa2f5455a967`。0.1.3 及更早用户需先手动安装一次；本机制不自动执行或覆盖安装。本次测试端口 5207、构建公证与上传验证进程、临时磁盘挂载均已清理。

## 0.1.5 启动故障修复与新增发布门槛

0.1.4 正式应用的原生 locale 模块错误地读取开发源码 `web/src/shared/i18n/en-messages.ts`，正式安装包不包含该源码，启动会发生 ENOENT。此前的签名、公证和模块测试未覆盖安装后的真实主进程启动；不能将旧版发布记录中的签名及公证通过当作安装可用性证明。

0.1.5 构建时从唯一 Web 词典生成并分发 `locales/en-messages.json`，正式运行只读随包数据。新增无开发源码的打包回归测试，以及 `verify-installed-desktop.mjs` 真实 DMG 安装与启动验收。`desktop:release` 在验收成功前不写 ready；发布和官网按钮同时要求 startupVerified。该验收会使用隔离的全新用户目录，不触碰用户原有知识库，且清理测试应用和子进程。

0.1.5 已通过三次真实运行验收：最终 DMG 复制安装、从公开下载地址重新下载后复制安装、安装到本机 Applications 后启动。每次均检查主窗口、本地 API、偏好设置、中英文界面与原生菜单、生产更新桥接，全部通过后关闭测试实例。原有 0.1.4 应用程序已备份到忽略提交的 `.runtime/installed-backup/`，用户资料目录保留。

正式文件为 230,039,760 字节，SHA-256 为 `f4647279bf6687ec44e38000f582d54b0904ef9c2858729ae42716a2d3495b28`，DMG 公证 ID `620eba3f-16b9-4a8c-bc46-86442cd44fab`，Accepted。665 项测试、类型检查和构建通过；打包结构回归在修复前复现 ENOENT，修复后通过。验收结果与真实界面截图保存在 `.runtime/installed-verification/`。

网页生成器现在保留并验证公开下载的实际 DMG，再运行同一套安装启动验收，通过后才恢复下载按钮。网站第 10 版曾暂停故障下载，第 11 版已恢复到 0.1.5，源码提交 `0458a3270cb7bc99cfeea48d4e7cee60c0724a39`。固定更新地址与新安装包摘要已再次验证匹配。

## 0.1.6 转写覆盖保护（已发布）

修复停止录音后明显变短的最终识别结果覆盖较完整预览的问题：最终文字不足对应预览的一半时，保留较完整预览及分段录音，并提示识别未完成。这是疑似截断保护，不是识别完整性保证。

匿名输入对照确认：旧版将 94 字预览覆盖为 21 字，修复后保留 94 字；空结果、较短的正常纠正和多段顺序的回归检查通过。类型检查、665 项测试及构建通过。最终 DMG 通过签名、Apple 公证及 Gatekeeper 校验，并复制到隔离目录完成真实安装启动、本地 API、中英文界面与菜单及更新桥接验收。测试进程、资料和临时挂载均已清理。

正式发布：https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.6 。安装包 230,032,632 字节，SHA-256 为 `4d809f6ce9253953fe483a6fcff0141fe1f530e302c4d3d142a9fac496efd06c`；应用公证 ID `acfc6830-e7f2-4d85-9375-00808c4e7cd2`，DMG 公证 ID `44ee11c5-6d25-4ba6-9a1c-86ed16db2c3d`，均为 Accepted。GitHub 草稿资产大小及摘要核对后公开，固定 latest-release 更新 feed 已切换 0.1.6。公开完整下载的大小和 SHA-256 再次匹配，0.1.5 检查器返回 available，0.1.6 返回 current；结果保存在 `.runtime/direct/public-verification-0.1.6.json`。本次未重新部署官网下载网站，客户端推送通过固定更新 feed 生效。

## 启动与加密设置回归

每次正式发布须针对最终安装包执行 `verify-first-install.mjs` 和 `verify-desktop.mjs` 的隔离验收：无开发环境的首次启动、保留记录及偏好的再次启动，以及保存加密 AI 设置后的重启读取。`verify-desktop.mjs` 必须确认加密格式、密钥不以明文落盘、模型设置一致且重启不重写密文。测试失败不得公开新版本。源码开发桌面端也必须执行同样的加密重启验收，不能只验证空配置。初始化失败通过私有运行时通道提供不含原始配置或密钥的原因；AI 设置失败不能引导用户更换知识空间。


## 0.1.9 发布验收（2026-10-29）

修复开发版桌面应用读取既有加密 AI 设置的问题，开发版与正式版均使用主进程钥匙串通道；启动失败返回脱敏提示，AI 设置失败不引导更换知识空间。页面或知识库切换不再自动中断协作任务，任务继续绑定原知识库；浏览器实测覆盖跨页面运行、从历史列表恢复及显式停止。

类型检查、680 项测试与构建通过。源码开发桌面端与最终公证应用的加密设置保存、重启读取、模型及密文保留验收均通过；最终应用首次隔离安装、匿名演示及再次启动通过。应用公证 `f370f430-88f9-448b-9930-eafc7cb6d32c`、DMG 公证 `501fea73-30cd-4509-9a4e-41776afe7f40` 均为 Accepted。DMG 与 ZIP 的真实启动、中英文界面和更新桥接、用户偏好保留，以及真实自动更新替换、自动重启、草稿和偏好保留均通过。

正式发布：https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.9 。DMG 为 230542128 字节，SHA-256 `5e0072f0a122c97bd1879f2f46e002e48d53f4119e9182e7be32a7f6a99ccacd`；ZIP 为 237095702 字节。草稿托管资产摘要核对后公开并切换 latest。公开 DMG 与 ZIP 均完整下载并核对大小及摘要，当前客户端检查为 current，模拟旧版为 available；官网下载 DMG 再次真实安装启动通过。结果见 `.runtime/direct/public-verification-0.1.9.json`。

官网通过 Sites 第 14 版部署成功，源码提交 `e6a06e2a6518dda253c78c24f8cc427235ae39b8`，部署 ID `appgdep_6ae331ec7a3c8191886f6d428cb705c4`，地址 https://the-way-here-support.charlielii.chatgpt.site/download/ 。仅下载页版本、固定下载链接和本次说明变化，其余八个文件摘要一致。客户端源码提交为 `77508ee34431ed610d46848dbbecb5b9af179882`，已推送 main。本次隔离测试的应用、进程、服务、挂载和资料均由验收脚本清理。

### 公开 iCloud 文档容器声明

桌面包的 `mac.extendInfo.NSUbiquitousContainers` 与 iPhone 声明同一个
`iCloud.com.thewayhere.shared` 容器：公开 Documents、允许任意目录深度、显示名
`The Way Here`。这项 Info.plist 元数据补齐不增加桌面 iCloud 签名 entitlement；
桌面仍沿用用户选择文件夹的访问流程。Apple 的
[iCloud 文档设计指南](https://developer.apple.com/library/archive/documentation/General/Conceptual/iCloudDesignGuide/Chapters/DesigningForDocumentsIniCloud.html)
说明 macOS 10.11 起无需启用 iCloud 签名能力访问 iCloud Drive 文档，但仍需声明容器。

`icloud-container-config.test.mjs` 校验实际打包配置、手机 plist 的容器一致性及桌面权限边界。
配置检查通过仅证明声明完整，不证明一次具体的跨设备上传故障已解决；本地验收包安装注册后，
仍须仅在独立 UUID 匿名验收目录观察真实文档到达与往返。

## 0.1.11 发布验收（2026-11-11）

本版改进话题与聊天历史导航、消息阅读位置、参考记录和 Wiki 构建状态。生活记录、近况回信与个人主线统一了阅读、编辑和目录布局，生活记录会保留面板开合状态。发布说明以 0.1.9 为上一公开版本。

GitHub 登录和写权限、Developer ID 与 `twh-direct` 均通过预检。类型检查、817 项测试与构建通过。正式验收改为从隔离的渲染界面连接签名应用，沿用关闭 Node 调试接口的生产配置。正式 DMG 与 ZIP 均通过启动、本地 API、中英文界面和更新桥接检查。首次启动、重启后的加密 AI 设置与实际偏好保留，以及真实自动更新替换、自动重启和草稿保留均通过。原生菜单操作在开发版验收中通过。

应用公证 `2fdcff71-27e8-49b6-905e-616aeaa76d12` 与 DMG 公证 `d0485944-bc31-4d50-836a-e4f58746b85b` 均为 Accepted，已附票据并通过 Gatekeeper。DMG 面向 Apple Silicon，要求 macOS 13.0 或更新版本，大小为 266991654 字节，SHA-256 为 `7e2d8ded142b872fe7740f8c066da684d0f51a98e4313152f4a80e4242e094f1`。ZIP 大小为 273576662 字节。

GitHub 草稿的五个资产摘要全部匹配后公开并切换 latest。公开 DMG 和 ZIP 已完整下载，大小与摘要均匹配。当前客户端检查为 current，模拟旧版检查为 available，并指向同一版本的固定下载。公开下载的 DMG 再次通过安装启动验收。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.11)

官网通过 Sites 第 15 版部署成功，源码提交 `b5b597eb1fb6bc54836fa4c6392d8e33b2667fbe`，部署 ID `appgdep_6af40f80c1ec8191981533968ed05d59`。新版下载页显示 0.1.11、267 MB、系统要求、更新说明和已核验的固定链接。旧域名跳转到当前域名，下载、帮助及隐私页均已从公开地址验证。隔离测试应用、进程、服务和挂载已清理。[官网下载](https://the-way-here-support.charlielii.chatgpt.site/download/)

## 0.1.12 发布验收（2026-11-21）

本版新增做梦功能：从人生阶段选择入梦点和反事实问题，仅用决策当时的冻结资料范围推演两至三条备选时间线，事后核对标注支持、反驳与未知并保留引文；梦境档案支持收藏、启示收入「已有理解」与再梦，任务可停止续跑并在完成或失败时通知。协作页实时展示任务活动，通知、模型引导页与知识库首页完善。源码提交 `c425296` 已推送 main；发布前补齐架构边界，把 `DreamStore` 移入 `modules/dreams/`，领域模块不再依赖 runtime。

发布当日 Apple 开发者账号因法律协议未签，公证预检返回 403；账号持有人在 developer.apple.com 接受最新《Apple Developer Program License Agreement》后约三分钟生效，公证通道恢复。类型检查、765 项测试与构建通过，Developer ID 与 `twh-direct` 预检通过。

应用与 DMG 公证 Accepted（DMG 公证 ID `9ded3df6-937e-4a22-836d-447c97b44a6a`），票据与 Gatekeeper 通过。DMG 为 267142469 字节，SHA-256 `3d73c10b072ebb0e3a2e701dcd7d852c62f31d2ec2a69adff24cf8cc511034ff`；ZIP 为 273725996 字节。正式 `release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；安装启动、中英文界面、偏好保留与真实自动更新替换均通过。

GitHub 发布 mac-v0.1.12 公开五个资产，托管 DMG 与 ZIP 已完整下载，大小与摘要均与本地一致；固定 update.json 与 latest-mac.yml 已切换 0.1.12 并核对摘要。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.12)

官网通过 Sites 第 16 版部署成功，站点源码提交 `bfd97a48d1f1d82dd3b446a32c3e7882bdde72b5`，版本 ID `appgprj_6acc91bdf8c88191b284de4be166ba5e~appgver_bb332c29e32c81918079939ac4045c18`，部署 ID `appgdep_6b0163c30e4c8191adcf1d54251359b1`，状态 succeeded。公开地址实测：下载页 200 并显示 0.1.12、268 MB、系统要求、更新说明与已核验的固定链接；旧域名跳转、帮助及隐私页均返回 200。`prepare-direct-site.mjs` 先核对本地哈希、票据与 Gatekeeper，再完整下载线上 DMG 核验并真实安装启动后才启用下载按钮。Sites 部署经站点源码 Git 仓库完成：推送同一提交后以 `sites_save_site_version` 保存版本、`sites_deploy_site_version` 部署；写凭据仅存内存，临时目录已删除，隔离测试应用、进程与挂载均已清理。[官网下载](https://the-way-here-support.charlielii.chatgpt.site/download/)

## 0.1.13 发布验收（2026-12-08）

本版支持多台 Mac 共同维护同一个知识库。Mac1 把知识库内容放进 iCloud Drive 等同步文件夹，另一台 Mac 在「新建知识库」里选「打开已有知识库」并选中同一文件夹即可继续维护，「文件」菜单和知识库菜单有同一入口。原始文件、Wiki、梦境档案、预测结果与「陪伴第几天」随文件夹同步，进行中的任务、对话历史和偏好留在各自的 Mac。内容清单按设备合并；文件尚未从 iCloud 下载或出现同步冲突副本时界面明确提示；「移动内容位置…」只移动当前知识库，内容在工作区之外的知识库删除时只从本机移除。另含 Pi 助手的沙箱命令执行与构建质量检查、任务快照按库保留最近 10 次，以及对话构建、导入上限、临时文件名、链接校验与标签工具的修复。功能提交 `e0e5e81`、`9f0be46`、`1bab606`，版本提交 `3160d76` 已推送 main。

类型检查、1000 项测试、lint（0 错误）与构建通过。首次构建在签名阶段以 `EMFILE` 中断，根因是签名库跟进目录符号链接（见「构建与验证」里的补丁说明），与应用代码无关；带上补丁后同一份源码重新构建。Developer ID 与 `twh-direct` 预检通过。应用公证 `f69efd9d-4f6e-407d-823a-16a9e99efc90`、DMG 公证 `d4e8591f-a3c8-4f77-a54e-1fec959940d5` 均为 Accepted，票据与 Gatekeeper 通过。DMG 面向 Apple Silicon，要求 macOS 13.0 或更新版本，大小 265344632 字节，SHA-256 `c0273309d2634d8f8a9f0d48e708a7a0cbe9aefb70b9e3fc158ae53ffa8db73f`；ZIP 为 270744481 字节。正式 `release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、本地 API、中英文界面、偏好保留，以及真实自动更新替换、自动重启和草稿保留均通过。

GitHub 发布 mac-v0.1.13 公开五个资产，托管摘要与本地一致后才公开并切换 latest。首次上传因本机代理端口中途变化而中断，留下未公开的草稿；重跑 `desktop:publish` 续传完成，这期间公开版本一直是 0.1.12。固定 `update.json`、`latest-mac.yml` 与 `SHA256SUMS.txt` 已从公开地址取回并与本地逐字节一致：0.1.12 客户端检查为 available，0.1.13 为 current，并指向同版本固定文件。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.13)

官网首次由 `desktop:site` 发布到 GitHub Pages：脚本从固定地址完整下载公开的 DMG，核对大小与 SHA-256 并真实安装启动后生成页面；`gh-pages` 提交 `711bba6380c77554103888c8394f8f1d67358397` 构建成功，根目录、`/download/`、隐私与支持四页均返回 200 且与本地逐字节一致，下载页显示 0.1.13、266 MB、系统要求、更新说明与已核验的固定链接。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/)。本机直连 `github.io` 可达，`chatgpt.site` 必须走代理。

旧 ChatGPT Sites 站点（标题「The Way Here 支持与隐私」，slug `the-way-here-support`）的 `/download/` 三页当天最后一次经 Codex 换成跳转页：源码提交由 `bfd97a48d1f1d82dd3b446a32c3e7882bdde72b5` 变为 `e0fb70d284e8cb313111f2898365e58ac2c495a3`，只改了 `dist/download/` 下的三个 HTML，其余 7 个已跟踪文件摘要不变；版本 ID `appgprj_6acc91bdf8c88191b284de4be166ba5e~appgver_08284ff8116481918ffca6d2e99db6c3`，部署 ID `appgdep_6b1821f050c08191bebc4dccb1d60c34`，状态 succeeded。公开地址实测：`charlielii` 域下的 `/download/`、`/download/privacy`、`/download/support`（含 `.html` 写法）均返回 200，页面用 meta refresh 和脚本跳到本站对应页面，目标地址均可到达；`finedeer64` 旧域名先 307 到 `charlielii` 再到达；站点根路径仍返回 200。此前三次尝试都在第一步查询站点时因 Codex 侧网络重连停下，没有改动任何文件。写凭据只留在 Codex 进程内，临时克隆已删除。本版客户端内置的隐私与支持链接已是本站地址。

仍未在真实的两台 Mac 上验收：iCloud 冲突副本的实际命名、未下载文件的读取表现、修改时间保留，以及临时文件加改名式写入的同步表现。隔离测试应用、进程、挂载与本次新建的临时目录均已清理。

## 0.1.14 发布验收（2026-12-09）

本版修复多台 Mac 共享知识库时实测发现的两处遗漏（提交 `3b74ea4`）。内容位置清单 `.the-way-here.json` 原先只带 `paths.wiki` 与 `paths.sources`，丢掉了 `paths.rules` 这类库内声明路径，另一台 Mac 打开后知识引擎会跳过库级规则推导。「移动内容位置…」复制目录后没有还原修改时间，索引与搜索的修改时间排序随迁移变化。0.1.13 及更早版本打开这类文件夹时仍不会登记 `paths.rules`，在那台 Mac 的 `the-way-here.config.yaml` 里手动补上即可；升级到 0.1.14 不会改写它已经登记过的条目。

验证依据：把一个真实知识库（1,187 个文件）迁入 iCloud Drive 后逐文件比对，缺失、多余、字节与修改时间差异均为 0。用全新工作区与全新应用状态目录走「打开已有知识库」流程（`GET /api/storage/open-plan` → `POST /api/vault/open`，0.2 秒），登记结果包含 `paths.rules`；迁移前后 1,140 个只读接口逐一比对，除内容位置与库列表外全部一致，含修改时间与搜索排序。知识引擎在两边均加载全部 7 个规则分段，`validate_wiki_links.py` 为 `files=1095 missing=0 ambiguous=0`。

iCloud 实测补充上一节的待验收项：同一目录在几分钟内删除后重建并写入更早的修改时间，iCloud 会把先前已上传的版本以「`名称 2.扩展名`」落回同一目录（本次 476 个，与原文件逐字节相同），应用把它们计入 `syncConflicts`；同步期间索引重建被拖慢到分钟级，收敛后同一重建 0.18 秒。跨设备的 iCloud 往返、未下载占位文件与临时文件改名式写入仍未在真实的两台 Mac 上验收。

发布流程自本版起不设代理（提交 `3c81ae8`、`2eb8c9d`）：随包 Node 复用跨目录共享缓存，缺失时按清华源 → npmmirror → 官方源回退；Python 已安装则不联网，PyYAML 先取离线缓存再回退清华 PyPI；Electron 默认 npmmirror 镜像。`desktop:release` 全程未设置代理，13 分 58 秒完成。此前对同一份代码跑过类型检查、1,005 项测试、lint（改动文件 0 错误）与构建。应用公证 `f15e567d-96aa-4b7d-a00b-df76876889a7`、DMG 公证 `103394be-678c-4e46-a058-c0d57ca717d0` 均为 Accepted，票据与 Gatekeeper 通过。DMG 265333022 字节，SHA-256 `4ed08bc1dfa9441e2c3d6ca5127ee1e11f5d61b91591dd3a8de0c4df417a74bb`；ZIP 270744739 字节。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留与原生自动更新替换均通过。

`desktop:publish` 同样未设代理：先建草稿，5 个资产逐个上传一次成功，2 分 03 秒完成；GitHub 返回的五个资产大小与 SHA-256 与本地产物逐一相同后才公开。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.14)

`desktop:site` 44 秒完成：经 `api.github.com` 核对公开 DMG 的大小、下载地址与服务端 SHA-256，再对公开资产做匿名首尾 64 KB Range 探测（`HTTP 206`、`Content-Range` 与字节一致），生成页面后经 Git Data API 快进更新 `gh-pages`（提交 `9ef239f525b71f18c5f46567cc413ef5587f4812`），Pages 构建成功，根目录与 `/download/` 三页从公开地址读回与本地逐字节一致，下载页显示 0.1.14、266 MB、系统要求与更新说明。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/)

脚本之外另行回验：`update.json`、`latest-mac.yml` 与 `SHA256SUMS.txt` 分别经 API 资产地址（直连）和客户端使用的固定 `github.com` 地址取回，均与本地产物逐字节一致；下载按钮指向的地址匿名请求返回 `206`，首 64 KB 与已公证 DMG 相同；用客户端的 `UpdateChecker` 对真实更新源检查，0.1.13 为 available（下载地址即本次资产），0.1.14 为 current。固定 `github.com` 地址在这台机器的网络下直连会超时，这一步回验用了系统代理；发版三步没有使用代理，只有向 `github.com` 推送源码仍需要代理或 `gh` 凭据的 HTTPS 推送。

## 0.1.15 发布验收（2026-12-11）

本版改进自定义模型构建 Wiki 的效率（提交 `948e8df`）：内容根之外的 Skill 文件可以直接读取，`edit_file` 未命中时指出最接近的行，来源快照把管道区块的变化记为 APPEND，实体审计与工具测试的临时文件不再带点前缀。发布前在 `studio/` 跑过类型检查、各包测试与构建，匿名 demo 库的质量门 9 步通过。

发布当晚本机系统代理对 Apple 的签名与公证服务不通：时间戳服务器经代理 6 次只通 1 次，直连 6 次全通。`codesign` 和 `notarytool` 跟随系统代理，前三次构建因此分别在签名和预检阶段中断。用户同意后，发布期间用 `networksetup` 关闭各网络服务的 HTTP 与 HTTPS 代理，结束时原样恢复，随后三步一次通过。系统代理开着时出现 `A timestamp was expected but was not found` 或公证服务连接丢失，先对比直连与经代理的可达性，不要改签名配置。

`verify-installed-desktop.mjs` 的断言原先只等匹配器默认的 5 秒，没有沿用页面设置的 20 秒；机器忙于签名和附票时，全新安装的首次打开会显示「正在打开此刻」超过 5 秒而被判失败。断言现在统一等待 20 秒。

`desktop:release` 未设代理，15 分 28 秒完成。应用公证 `a863d866-a461-41c3-bf66-314cfd1ee73a`、DMG 公证 `370fde27-b2a6-4d11-8066-b79bd44dfc51` 均为 Accepted，票据与 Gatekeeper 通过。DMG 265390665 字节，SHA-256 `efd1682ed9fbc05076fd4bb1e9d71dfa83bb4d5cbdc62978c3adbc6feba903b4`；ZIP 270755918 字节。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留与原生自动更新替换均通过。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.15)

`desktop:publish` 与 `desktop:site` 同样未设代理，均一次成功，两步合计不到 4 分钟。GitHub 公开的五个资产大小与 SHA-256 和本地产物逐一相同；`releases/latest/download/` 下的 `update.json` 与 `latest-mac.yml` 都指向 0.1.15。官网 `gh-pages` 提交 `e13ccc79cef27ddb8c1d43b5eec93556316e5b0a`，根目录与 `/download/` 三页均返回 200，下载页显示 0.1.15、266 MB 与本版更新说明。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/) 验收用的进程、用户目录和挂载均已清理，没有覆盖或重启用户正在使用的应用。

## 0.1.16 发布验收（2026-12-20）

本版新增「旅人手记」外观：整个应用可以换成一本手记，偏好设置新增「外观」页签，与默认外观当场切换（提交 `b44c7ed`、`ea8451e`、`fec7a4d`）。Mac 可以打开 iPhone 共享位置里这台 Mac 还没登记的知识库（`eca97f3`、`4c057aa`、`b4b79d2`）。打开应用不再等本机 Codex 的模型列表（`cbc2956`）。构建侧：质量门在一次 AI 任务里只跑一次（`1e6423b`），构建 Agent 的工具少撞沙箱和路径错误（`df7db7c`），构建规则补上「新页还是旧页」的判断（`4fb88a1`）。另有开发版与正式版各用独立数据目录、接口对类型不对的输入返回带原因的失败、英文缺译补齐。

发布前在 `studio/` 跑过类型检查、lint（0 错误）、各包测试与构建。未设代理，系统代理关闭。应用公证 `f787182c-db3d-4640-873c-f4879dd0618a` Accepted，票据与 Gatekeeper 通过。DMG 277927797 字节，SHA-256 `d6208bb25d74105d381eed24bea943f0ac77307efc5087382ef06ccad26775bc`；ZIP 283343186 字节。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留与原生自动更新替换均通过。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.16)

`desktop:publish` 与 `desktop:site` 均未设代理、一次成功。GitHub 公开的五个资产大小与 SHA-256 和本地产物逐一相同，`releases/latest` 已是 mac-v0.1.16。官网 `gh-pages` 提交 `5096b8dc221b1a4c301b9cc7e2254cbf42075bdf`，公开地址读回的下载页显示 0.1.16。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/) 验收用的进程、用户目录和挂载均已清理，没有覆盖或重启用户正在使用的应用。

## 0.1.17 发布验收（2026-12-20）

本版让检查更新与下载不再依赖 `github.com`（提交 `72ea71b`）：客户端先读官网上的 `update.json` 与 `latest-mac.yml`，安装包经 GitHub API 的资产地址下载，Release 原地址保留为第二入口；发官网时多带这两份文件并读回核验。做法与限制见上文「检查更新与下载不再依赖 github.com（0.1.17 起）」。已安装的 0.1.16 及更早版本只认原地址，要开着代理检查更新一次或手动安装。

发布前在 `studio/` 跑过类型检查、lint（0 错误、549 条警告，与改动前相同）、1237 项测试与构建。系统代理开着；发版前实测 Apple 的时间戳与公证接口经代理稳定可达，签名身份与公证凭据预检通过，没有关闭代理。应用公证 `03e73e2b-3ad1-423a-a189-d90e0fe752d7` Accepted，票据与 Gatekeeper 通过。DMG 277973055 字节，SHA-256 `6fcd7a95416475d8a075d4172381b424d16a5e3dd777862d72e97ce5a08d71ab`；ZIP 283344099 字节。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留，以及随包更新组件的原生替换与重启均通过。`desktop:release` 13 分 52 秒。

`desktop:publish` 2 分 22 秒、`desktop:site` 73 秒，均一次成功，未设代理环境变量。GitHub 公开的五个资产大小与 SHA-256 和本地产物逐一相同，`releases/latest` 已是 mac-v0.1.17。官网 `gh-pages` 提交 `bfcc2d9d57bf2fc5ec79eec60ad61082e80ff737`，这次连同 `download/update.json` 与 `download/update/mac-v0.1.17/latest-mac.yml` 一起发布，公开地址读回的六项均与本地一致。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/) 显示 0.1.17、278 MB。

脚本之外另做验收，不发布任何内容：用产品里的 `UpdateChecker` 与 `createMacInstaller`，在真实 Electron 中以 0.1.16 的版本号运行。检查与清单走直连：只用官网地址即返回 0.1.17，全程没有访问 `github.com`；官网清单写的是不带路径的 ZIP 文件名和 API 资产地址；经该地址直连取回安装包首尾各 64 KB，与已验证的 ZIP 逐字节相同。完整下载那一段走了本机代理（当晚直连被限速到几十 KB/s，跑不完），下载完成后 SHA-512 与 feed 一致。旧客户端读取的固定地址仍返回 0.1.17 的 `update.json`。验收用的进程、缓存和临时目录均已清理，没有碰用户正在使用的应用。

## 0.1.18 发布验收（2026-12-25）

本版按用户提供的 v2 设计稿重做默认外观的「理解自己」页（提交 `30c46fb`）：顶部一句归纳，台面上只列主线，主线原地展开来龙去脉与唯一蓝底的「现在的做法」；循环、系统、模型作为线索挂在主线下缩进展开，还能顺着「接着往里读」继续往里看；证据和更多细节默认收起，不再跳页，也没有「打开完整原文」。右侧栏改为本页目录、已读进度与四种线索图例；正文链接指向判断时原位展开，指向其他页面时开只读预览。页面依据见 `apps/web/DESIGN.md`「2026-12-25 理解自己 · 三层路径」。

发布前在 `studio/` 跑过类型检查、lint（0 错误、552 条警告）、1333 项测试与构建。系统代理开着时，首次 `desktop:release` 在签名阶段以「A timestamp was expected but was not found」中断：`codesign` 的时间戳请求经代理偶发超时（同一服务直连 4 次全通、经代理 4 次中 1 次超时），产物未公开。经用户同意，构建期间关闭各网络服务的系统代理并在结束后恢复为 `127.0.0.1:33100`，随后一次通过。应用公证成功（electron-builder 报告 notarization successful），DMG 公证 `8a763a1c-725f-40b5-8d0b-07e5aec89d33` Accepted，票据与 Gatekeeper 通过。DMG 277988757 字节，SHA-256 `c1f3b27845a6b858730f46acfcdcbb4b0eb4b5320f7c2dd86eea6fbc7e87e621`；ZIP 283360821 字节，SHA-512 `7aX6dhGyw/VBfoV8EfA4q+vXHhL0w4SaWPTrFWOWGbDgkpEJ2oAvifITbjScQhFgUYGqPZ7+XlMPTie2n9/OzQ==`。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留，以及随包更新组件的原生替换与重启均通过。`desktop:release` 18 分 37 秒。

上传前 `spctl` 复验经系统代理连不上 `api.apple-cloudkit.com`（当时本机代理端口已无监听），`desktop:publish` 与 `desktop:site` 因此在关闭系统代理的状态下直连完成，结束后同样恢复代理设置，两步合计约 3 分钟。GitHub 公开的五个资产大小与 SHA-256 和本地产物逐一相同，`releases/latest` 已是 mac-v0.1.18。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.18) 官网 `gh-pages` 提交 `0398f2547c2fb33c14f9b469f27ef8155fa9d62e`，公开地址读回的 `download/update.json` 与本地逐字节一致（SHA-256 `45276813981170d3fb298344814763f3e2292abc0b43eb91928c545f4f473003`），`download/update/mac-v0.1.18/latest-mac.yml` 描述同一 ZIP 与 API 资产地址，下载页显示 0.1.18、278 MB 与本版更新说明。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/)

## 0.1.19 发布验收（2026-12-28）

本版在默认外观的「理解自己」「近况回信」「人与世界」三个页面加入「聊聊」对话入口（提交 `363b60f`）：每条主线、每封信和每个打开的人物只把所点的那一块内容带进只读对话，引用框可「换一句／一段／一块聊」并同步高亮页面；输入区可在聊天模式和纠正观点之间切换，纠正由 Agent 用 `<page-revision>` 标记给出改写提议，采纳后主线与人物页原地改写、回信另存新版本且原信保留，可撤销与标存疑。「看见未来」及只为它服务的了解度扫描已下线（`6712b4d`），iPhone 共享位置（`99ec038`）在 Mac 显示 iCloud 上传进度、手机端找不到知识库时自动重查，另修正了指向「偏好设置 → 存储」的提示（`fae14dd`）。

发布前在 `studio/` 跑过类型检查、lint（0 错误、484 条警告）、1243 项测试与构建。开始时系统代理指向 `127.0.0.1:33100`，该代理连不上（请求超时），经 `codesign --timestamp` 实测会报「A timestamp was expected but was not found」；经用户同意，构建与上传期间关闭 5 个网络服务的 HTTP/HTTPS 代理，结束后按原设置恢复为 `127.0.0.1:33100`。关闭代理后时间戳自测通过，`desktop:release` 11 分 34 秒一次成功；应用公证成功（electron-builder 报告 notarization successful），DMG 公证 `ef1633ae-bc9d-4ff2-af57-6f31c7851b5d` Accepted，票据与 Gatekeeper 通过。DMG 277924701 字节，SHA-256 `3617ef4990f019de58d5ca7e79783eb1bb01f91ee0a69161f2a6263119c4f3e7`；ZIP 283295253 字节，SHA-512 `i+yFxjqJa2Qb7Uut0vyEyvlG6dUTrkzXyYTkPPa76Eir+k/rugX7bCzbzFg8wIV9jdyutB06tZGzPerYBB0dWw==`。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留，以及随包更新组件的原生替换与重启均通过。

`desktop:publish` 2 分 31 秒、`desktop:site` 52 秒，均一次成功，未设代理环境变量。GitHub 公开的五个资产大小与 SHA-256 和本地产物逐一相同，`releases/latest` 已是 mac-v0.1.19。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.19) 官网 `gh-pages` 提交 `02cf6eddc91e1cc6e34103c310dca5f857e5f35e`，公开地址读回的 `download/update.json` 与本地逐字节一致（SHA-256 `799442279bbfb701633d97963a242a47dc53ff4910393c8f7b2c573d34f6ba69`），`download/update/mac-v0.1.19/latest-mac.yml` 描述同一 ZIP 与 API 资产地址（SHA-256 `12128579c5a14c58d73144507032b7cd361f4e172a5d6596e0d10d67a183774f`），下载页显示 0.1.19、278 MB 与本版更新说明。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/)

## 0.1.20 发布验收（2026-12-28）

本版按用户提供的「W 之路」设计稿重做默认外观的「已有理解 · 总览」页（提交 `8100b87`、`1f63c32`）：阶段、条目和分量从当前知识库推导，精选、常规、全部三档和颜色类别共用按阶段配额的选择规则，布局按可见条目动态缩放并保证不重叠；悬停可预览并高亮跨段来路，点击在右侧阅读原文、依据和相连理解，可展开整页，没有条数提示、底栏和结构图入口。另包含「聊聊」引用对话的三处修复（`1a0002c`）、iPhone 重开 App 连接丢失与点「使用」没反应修复（`5d81842`），以及 `c6d98a1` 已在 main 的 iPhone 三栏底部入口、多条临时记录一起保存与近况回信只读。

发布前在干净的已推送源码上跑过类型检查、lint（0 错误、484 条警告）、1259 项测试（wiki 33、life-views 26、run-manager 17、server 448、web 644、scripts 15+76）与构建。开始时系统代理仍指向 `127.0.0.1:33100` 且端口没有监听，时间戳与公证预检会超时；构建期间临时关闭 5 个网络服务的 HTTP/HTTPS 代理，结束后按备份恢复为 `127.0.0.1:33100` 并重新连接了 WWW加速（33100 重新监听，代理请求返回 200）。直连时间戳自测与公证历史预检通过后，`desktop:release` 15 分 02 秒一次成功；应用公证成功，DMG 公证 `1904f6c9-c19c-4410-8f9e-137eb9c87f6b` Accepted，票据与 Gatekeeper 通过。DMG 277852853 字节（约 278 MB），SHA-256 `1f6a32133f3999b8c3192972c571dea2a2cba66d65389cfc4892be4ea9f5672a`；ZIP 283302902 字节，SHA-512 `zl54mx2elmymlF/4cyCZx7C0we65UXqGfNQE+tSavFVmxC92uFMbhn/0wkETB6hB0YWnQ2+Z22SmEUlqrsv6Rw==`。`release.json` 的 ready、startupVerified、autoUpdateVerified、preferencesVerified 均为 true；DMG 与 ZIP 的真实安装启动、偏好保留，以及随包更新组件的原生替换与重启均通过。

`desktop:publish` 2 分 34 秒、`desktop:site` 1 分 12 秒，均一次成功，未设代理环境变量。GitHub 公开的五个资产大小与 SHA-256 与本地逐一相同，`releases/latest` 已是 mac-v0.1.20，tag `mac-v0.1.20` 指向 `c6d98a1`。[GitHub 正式发布](https://github.com/lihaozheCharlie/the-way-here/releases/tag/mac-v0.1.20) 官网 `gh-pages` 提交 `6a838c9cfe3b49ea72fa22a112de19d9c9110ab1`，公开地址读回的 `download/update.json` 与本地逐字节一致（SHA-256 `b0cc5999570b076b2858cc4bd9b383ce6d6f7092bf08b72166f819fe8ae41283`），`download/update/mac-v0.1.20/latest-mac.yml` 指向本次 ZIP 与 API 资产地址（SHA-256 `25fdec0e3df69556765a0f69246ab2827d2e24b840cee826b7fc4d109448a3c0`），下载页显示 0.1.20、278 MB 与本版更新说明。[官网下载](https://lihaozhecharlie.github.io/the-way-here/download/)
