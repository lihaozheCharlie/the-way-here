# iPhone 宿主

The Way Here 的 iPhone 端是一个薄客户端：原生 iOS 17+，底部只有「此刻」「记录」「近况回信」三个入口，没有中间大按钮。它不调用任何大模型，也没有自己的服务器；手机直接读写 iCloud 共享位置里知识库的生活记录，阅读 Mac 写好的近况回信，整理与构建在 Mac 上完成。

## 两端如何协作

- **共享位置**是 iCloud 容器 `iCloud.com.thewayhere.shared` 的 `Documents/`。其中每个直接子文件夹只要含 `.the-way-here.json` 就是一个内容根，两端用同一条规则找到它。
- Mac 用「偏好设置 → 存储 → iPhone → 移到 iPhone 共享位置…」把当前知识库写进 `Documents/The Way Here/`，一个内容根可含多个知识库。iPhone 新建的知识库各占一个以知识库名命名的文件夹，内部布局与 Mac 新建的一致（`app/<id>/sources`、`app/<id>/wiki`）；id 形如 `iphone-xxxxxxxx`，不会与 Mac 的 `personal`、`personal-2` 相撞。Mac 在「新建知识库」里列出共享位置里这台 Mac 尚未打开的知识库，点「打开」即登记。
- 没有开启 iCloud 时，手机提示并允许在本机新建。这类知识库存在 App Group 的 `Libraries/` 下，Mac 看不到；开启 iCloud 后可在「设置 → 知识库」迁入共享位置：先复制、清单最后写入，新位置打开成功后才删除本机副本。
- 手机把记录直接写进共享容器里的 `sources`。文件是唯一副本：没有本地副本、任务队列或三方合并，iCloud 负责把它送到 Mac。还没下载到手机的记录在列表里只有标题，打开时再下载。
- 手机保存的每个文件都叫 `原文 YYYY-MM-DD iPhone-xxxxxxxx.md`，正文与 Mac 的「只存原文」一致。这个名字是跨设备契约：Mac 端的 `PhoneCaptures`（`apps/server/src/runtime/phone-captures.ts`）只凭文件名认出 iPhone 记录，登记进导入历史，并在知识库空闲时自动构建。构建过的记录不会再次自动构建，失败的留在待构建里由用户重试。
- 手机编辑已有记录时校验内容哈希。文件已被 Mac 改过，手机的修改另存为 `…conflicted copy-iPhone-<id>.md`，沿用 Mac 能识别的冲突副本命名。
- 「此刻」的保存按钮写一份原文；白天可以先点「暂存」把多条临时记录放进「待保存」列表（只存在这台手机），晚上点「全部保存」一次写成多条记录。
- 「近况回信」是单独的底部入口，不在「记录」里：Wiki 里 `12 ` 开头目录下的 `YYYY-MM-DD 标题.md`，识别规则与桌面索引相同（`packages/wiki-core/src/page-paths.ts`），不含「总览」页。回信在手机上只读，可调字号、朗读、导出，不能编辑或删除；Wiki 的其余页面不在手机上显示。回信同样没有副本，未下载的在列表里只有名字，打开时再下载。
- 已连接过的知识库在下次启动时直接回到上次打开的那个：启动先显示恢复中而不是连接页，连接页只在确实没有可用知识库时出现。
- 手机只读得到容器 `iCloud.com.thewayhere.shared`，普通 iCloud Drive 里同名的文件夹它看不到。在 Mac 上用「偏好设置 → 存储 → iPhone」里的「移到 iPhone 共享位置…」把知识库放进去；同一页「存储位置」里的「移动内容位置…」只是换一个普通文件夹，即使选的是 iCloud Drive 里的文件夹，手机也看不到。
- 刚移过去的知识库要等 iCloud 同步，通常几分钟。Mac 的「存储 → iPhone」一组读 iCloud 的上传进度（`desktop:icloud-sync-status` 调原生辅助程序 `icloud-sync-status` 数每个文件的上传标记，有没传完的每 4 秒重读）；手机的「连接知识库」页没找到时每 5 秒自己重查，只说「还没有出现在 iCloud 里」，不说找不到。
- 草稿历史与最近删除只存在这台手机，不进 iCloud。

## 验证

在 `studio/` 执行：

```sh
pnpm ios:prepare
pnpm ios:verify
pnpm ios:build
pnpm ios:test
```

`ios:verify` 会真实执行全部 Swift XCTest、各原生目标的 Swift 语法检查和模拟器 SDK 下的整体编译。没有完整 Xcode 时，输出明确的未验证状态；`ios:build` / `ios:test` 则失败，不能把语法解析当成 iPhone 编译。`ios:test` 需要 Xcode 已完成首次启动并装有 iPhone 模拟器 runtime：CoreSimulator 版本落后于 Xcode 时模拟器会被禁用，此时先打开一次 Xcode。

2026-12-28 实测：核心库 XCTest 43 项通过，主 App、分享扩展与小组件在模拟器 SDK 下整体编译通过；`UITests` 的 27 项在 iPhone 17 模拟器（iOS 26.1，Xcode 27.3）上全部通过。界面测试用 `TWH_UI_TEST_CLOUD=off` 让夹具里代替 iCloud 的文件夹缺席，以此走本机新建与迁入 iCloud 的流程；夹具的 Wiki 里放了两封匿名回信和总览页，回信的两条用例据此走列表、阅读与空状态。模拟器没有设置密码时，系统的密码界面会一直等着输入，所以 App 锁那条用例只断言锁定时内容不露出；Face ID 与设备密码的通过和拒绝仍要在真机上验收。这台模拟器的录屏里中文显示为方框，用例按控件标签定位，不受影响。

安装并首次打开 Xcode，安装一个 iPhone 模拟器 runtime、接受系统所需组件后，构建脚本会优先使用 `/Applications/Xcode.app`，不修改全局开发者目录。打开 `TheWayHere.xcodeproj` 可进行原生调试。工程由 `scripts/generate-ios-project.py` 生成；新增文件后运行 `ios:prepare`。修改生成工程的目标设置时应修改生成器。

真机签名需要在 Apple 开发者配置中为主 App 和分享扩展配置同一 Team、App Group `group.com.thewayhere.shared` 和 iCloud 容器 `iCloud.com.thewayhere.shared`。模拟器构建禁用代码签名；通过模拟器不能证明真实 iCloud 同步、系统权限或小组件、快捷指令已通过验收。

## 代码边界

- `Sources/TWHCore`：内容清单解析、按位置发现内容根（`LibraryLocation`）、新建知识库与本机迁入 iCloud（`LibraryCreation`）、知识库直接读写（协调读写、按需下载、哈希校验的编辑、冲突副本）、本机草稿历史与回收站。
- `App`：SwiftUI 的欢迎、连接与新建知识库、此刻、记录、阅读、全文搜索、设置与系统入口。语音识别只用 Apple 的本机识别，不回退到服务器，也不保留录音。
- `Extensions`：分享扩展（只收文字与链接，直接写进上次打开的知识库，不论它在 iCloud 还是本机）、小组件、控制中心控件、App Intents、录音实时活动。
- `Resources`：界面文案由 `scripts/prepare-ios-resources.ts` 生成。脚本扫描源码里的全部中文字面量，英文只来自 `NativeTranslations.json`，缺一条即失败；该表只用于生成 `.lproj`，不进安装包。
- `Tests` 是核心库的 XCTest，`UITests` 是 Xcode 模拟器下的界面测试。

Xcode 工程不进入仓库，首次打开前运行 `ios:prepare`。签名团队从本机环境或忽略的本地配置读取，生成工程不是另一份需要手工维护的设置。
