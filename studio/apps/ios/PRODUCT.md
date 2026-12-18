# The Way Here iPhone

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Stack

原生 iOS 17+，SwiftUI 与 Apple 系统框架。SwiftPM 包 `TWHCore` 负责可测试的文件读写。手机不运行模型，也不依赖任何 TypeScript 领域逻辑；整理与 Wiki 构建全部在 Mac 上。

## Users

已在使用 The Way Here 桌面版的个人用户，在生活现场用文字或语音记一段，并在碎片时间回看自己的记录。

## Capabilities and Constraints

两个入口：「此刻」（键盘输入、本机语音识别）和「记录」（按月与按文件夹浏览、阅读、编辑、全文搜索）。另有系统分享、主屏小组件、锁屏小组件、快捷指令与录音实时活动。

语音只用于本机识别，转成文字后录音即丢弃；搜索是全文匹配，不用任何向量或语言模型。除此之外的能力都不在手机端：理解、整理、命名和阅读位置记忆都不做，交给 Mac 或留给用户。

知识库属于 Mac。手机直接读写共享 iCloud 容器 `iCloud.com.thewayhere.shared` 里的同一份文件，不保留副本；尚未下载的记录打开时再取。编辑带内容哈希校验，冲突保留两份。手机保存的文件名 `原文 YYYY-MM-DD iPhone-xxxxxxxx.md` 是跨设备契约，Mac 凭它自动登记并构建。

## Boundaries

不调用大模型，没有服务器，不读取相册。不创建、迁移或重命名知识库，不构建 Wiki。草稿历史与最近删除只留在本机。把知识库放进共享位置由用户在 Mac 上明确操作。未安装完整 Xcode 的环境不能声称已通过 iOS 编译、模拟器或真机验收。

## Brand Commitments

沿用蓝白、衬线阅读与 iOS 原生导航设计，不另行设计品牌。
