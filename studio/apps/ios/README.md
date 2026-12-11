# iPhone 宿主

The Way Here 的 iPhone 端是一个薄客户端：原生 iOS 17+，只有「此刻」和「记录」两个入口。它不调用任何大模型，也没有自己的服务器；知识库属于 Mac，手机通过同一个 iCloud 容器直接读写其中的生活记录。

## 两端如何协作

- 知识库登记在 Mac 上。内容根里的 `.the-way-here.json` 清单随内容进入共享容器，手机只读取它，不创建、不迁移知识库。
- 手机把记录直接写进共享容器里的 `sources`。文件是唯一副本：没有本地副本、任务队列或三方合并，iCloud 负责把它送到 Mac。还没下载到手机的记录在列表里只有标题，打开时再下载。
- 手机保存的每个文件都叫 `原文 YYYY-MM-DD iPhone-xxxxxxxx.md`，正文与 Mac 的「只存原文」一致。这个名字是跨设备契约：Mac 端的 `PhoneCaptures`（`apps/server/src/runtime/phone-captures.ts`）只凭文件名认出 iPhone 记录，登记进导入历史，并在知识库空闲时自动构建。构建过的记录不会再次自动构建，失败的留在待构建里由用户重试。
- 手机编辑已有记录时校验内容哈希。文件已被 Mac 改过，手机的修改另存为 `…conflicted copy-iPhone-<id>.md`，沿用 Mac 能识别的冲突副本命名。
- 手机只读得到容器 `iCloud.com.thewayhere.shared`，普通 iCloud Drive 里同名的文件夹它看不到。在 Mac 上用「偏好设置 → 通用 → iPhone → 移到 iPhone 共享位置…」把知识库放进去，不要用「存储位置」里通用的「移动内容位置…」。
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

2026-12-11 实测：核心库 XCTest 27 项通过，主 App、分享扩展与小组件在模拟器 SDK 下整体编译通过；`UITests` 的 12 项在 iPhone 17 Pro 模拟器（iOS 26.1）上全部通过。模拟器没有设置密码时，系统的密码界面会一直等着输入，所以 App 锁那条用例只断言锁定时内容不露出；Face ID 与设备密码的通过和拒绝仍要在真机上验收。这台模拟器的录屏里中文显示为方框，用例按控件标签定位，不受影响。此前带模型、理解、照片的旧客户端的回归记录见 [docs](../../docs/IOS-XCODE-REGRESSION.md)，只作历史参考。

安装并首次打开 Xcode，安装一个 iPhone 模拟器 runtime、接受系统所需组件后，构建脚本会优先使用 `/Applications/Xcode.app`，不修改全局开发者目录。打开 `TheWayHere.xcodeproj` 可进行原生调试。工程由 `scripts/generate-ios-project.py` 生成；新增文件后运行 `ios:prepare`。修改生成工程的目标设置时应修改生成器。

真机签名需要在 Apple 开发者配置中为主 App 和分享扩展配置同一 Team、App Group `group.com.thewayhere.shared` 和 iCloud 容器 `iCloud.com.thewayhere.shared`。模拟器构建禁用代码签名；通过模拟器不能证明真实 iCloud 同步、系统权限或小组件、快捷指令已通过验收。

## 代码边界

- `Sources/TWHCore`：内容清单解析、知识库直接读写（协调读写、按需下载、哈希校验的编辑、冲突副本）、本机草稿历史与回收站。
- `App`：SwiftUI 的此刻、记录、阅读、全文搜索、设置与系统入口。语音识别只用 Apple 的本机识别，不回退到服务器，也不保留录音。
- `Extensions`：分享扩展（只收文字与链接，直接写进共享知识库）、小组件、App Intents、录音实时活动。
- `Resources`：界面文案由 `scripts/prepare-ios-resources.ts` 生成。脚本扫描源码里的全部中文字面量，英文只来自 `NativeTranslations.json`，缺一条即失败；该表只用于生成 `.lproj`，不进安装包。
- `Tests` 是核心库的 XCTest，`UITests` 是 Xcode 模拟器下的界面测试。

Xcode 工程不进入仓库，首次打开前运行 `ios:prepare`。签名团队从本机环境或忽略的本地配置读取，生成工程不是另一份需要手工维护的设置。
