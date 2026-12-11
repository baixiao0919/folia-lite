<div align="center">

# Folia · Lite 1.2.1

**Folia 安卓精简版 —— 个人构建**

原生读系统播放 · 原版 WebView 界面 · 带上游未合并的修复

![Android](https://img.shields.io/badge/Android-8.0%2B-3DDC84?style=flat-square&logo=android&logoColor=white)
![Kotlin](https://img.shields.io/badge/Kotlin-2.2-7F52FF?style=flat-square&logo=kotlin&logoColor=white)
![License](https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square)

</div>

---

Folia-Lite 是 Folia 的安卓精简版：原生 Kotlin 负责读取系统正在播放的音乐（通知 / MediaSession）、歌词匹配与播放控制，界面是一个 WebView，里面跑的是 **Folia 原版的界面组件**（电台墙、播放页、播放胶囊、面板、歌词匹配窗口、字幕调节、歌词动画选择器），不是另画一套。

本仓库是基于 [`furry-maimai-fork/folia-lite`](https://github.com/furry-maimai-fork/folia-lite) **1.2.1** 的个人构建，只叠上游暂未合并的修复。**不含任何第三方网盘 / 账号登录（含飞牛 fnOS）相关代码**；早期的 1.1.4 自用线已归档，不再维护。

## 内置修复

| 问题 | 原因 | 改法 |
| :--- | :--- | :--- |
| 安装后首屏黑屏 | `web/` 与同级 `../folia-major/` 各带一份 React，产物打进两个实例，hooks 取到 null | `vite.config.ts` 加 `resolve.dedupe`（react / react-dom / jsx-runtime） |
| 文字 PV 操作台读不到歌词 | 模组沙箱里 `playback` 是空壳、`lyrics` 没有 `getLines`，开台即抛 TypeError | 补 `playback.getState()` 与 `lyrics.getLines()`；活数据发布在 `LiteApp` 外壳，不挂舞台上下文 |
| Android 10 顶部 79px 黑条 | Activity 无 `windowLayoutInDisplayCutoutMode`，且 `ALWAYS` 是 API 30 常量，低版本被忽略 | Activity 加 `shortEdges`；`FullscreenCutout` 按版本取 `ALWAYS / SHORT_EDGES` |

三处修复已向上游仓库提 PR，合并后本仓库会自动撤掉，不再重复维护。

## 功能

- **电台墙**：只有正在播放的那一张卡；卡片控制条里的上一首 / 下一首直接切原生的播放队列。没歌时显示一张「恢复系统播放」的卡，点了由系统选择上一次的播放应用。
- **播放页**：整页原版可视化歌词；点空白收起全部 UI，再点放回；右上角 HUD 投影会镜像画面、拉满亮度并隐藏所有界面，双击退出。
- **底部胶囊**：上一首 / 下一首两个槽位；上方快捷行是字幕调节、歌词动画和睡眠定时，睡眠定时激活后控制条上方显示倒计时。
- **面板**（封面 / 设置 / 歌词 / 关于）
  - 设置：字幕设置、HUD 投影、原版歌词样式选择器（带会动的缩略图）、动画参数、背景与背景参数、帧率限制（60 / 90 / 120 FPS）、固定唤醒平台、歌词字号、保持屏幕常亮。
  - 歌词：当前歌词来源、时间轴偏移、手动匹配（原版歌词匹配窗口，右侧预览会显示歌词、逐字 / 翻译徽标）。自动匹配优先逐字歌词，没有逐字时用逐行。
  - 关于：版本、仓库地址、QQ 群 1050229473（可复制）。
- **全量模式**：播放页面板 → 设置 → 「全量模式」，把 WebView 直接切到 [B 站 Toy 上的完整版 Folia](https://www.bilibili.com/toy/foila)。UA 伪装成 B 站 App 的站内环境，页面顶部那条「B站内打开」白条不会出现。这是单向入口：不写偏好，进入后只能重启应用回到 Lite，下次冷启动仍然是 Lite。
- **权限**：没有通知使用权时显示全屏网页提示，未授权不能进入主界面；授权后返回自动进入。
- **悬浮窗**：设置里开启，原生全屏透明窗口里只跑可视化舞台，触摸穿透；可调透明度，可切换「所有应用 / 仅桌面」，本应用前台时隐藏，无歌词 5 秒后淡出。需要悬浮窗权限；仅桌面模式还需要使用情况访问权限。

## 目录

```text
app/                原生 Kotlin（通知监听、MediaSession、歌词六源、WebView 桥）
  src/main/java/com/folialite/
  src/main/res/     图标与主题
web/                WebView 前端（Vite，直接引用 ../folia-major 的源码组件）
  src/app/           桥数据 → 原版 store、整页外壳、权限门
  src/pages/         电台墙 / 播放页
  src/panel/         面板、歌词匹配、字幕、歌词动画
  src/lite.css       只放「删掉用不到的按钮」等定向规则
```

## 构建

前端组件直接来自 [`folia-major`](https://github.com/furry-maimai-fork/folia-major)，本仓库不复制它们的源码。请把 `folia-major` 检出到与本仓库**同级**的目录（即 `../folia-major`），并保持它只读、不要修改。

```bash
# 1. 前端：src 里的 @ 别名指向 ../folia-major/src
cd web
npm install          # vite / @vitejs/plugin-react
npm run build        # 输出到 ../app/src/main/assets/webui

# 2. 原生
# local.properties（不要提交）：
#   sdk.dir=D:/Android/sdk
#   folia.storeFile=D:/path/to/your-release.jks
#   folia.storePassword=...
#   folia.keyAlias=...
#   folia.keyPassword=...
./gradlew :app:assembleRelease
```

`local.properties` 里没有 `folia.*` 时，release 不签名；debug 会退回默认 debug 签名。签名文件、口令和构建产物都不会进仓库。

## 自动构建

`.github/workflows/android.yml` 会在 push 到 `master`、推送 `v*` tag 或手动触发时构建 APK：

- `master` / 手动：生成 APK 并上传 Actions artifact；
- `v*` tag：构建签名 APK，并用 `softprops/action-gh-release` 发布 GitHub Release。

需要在仓库 Secrets 里配置：

| Secret | 用途 |
| :--- | :--- |
| `FOLIA_MAJOR_TOKEN` | 读取私有的 `furry-maimai-fork/folia-major`（PAT） |
| `KEYSTORE_BASE64` | 签名 keystore 的 base64（`base64 -w0 file.jks`） |
| `KEYSTORE_PASSWORD` / `KEY_ALIAS` / `KEY_PASSWORD` | 签名口令 |

没有签名 secrets 时 CI 只出 debug APK，不发布 Release。

## 免责声明

- 本项目仅供个人学习与自用，不提供、不内置、不代理任何音源，也不绕过任何平台的付费或版权限制。
- 播放内容与歌词数据均来自你手机上已安装的音乐应用及其系统播放通知，版权归对应平台与权利人所有。
- 使用本软件产生的任何后果由使用者自行承担；请支持正版，平台接口变化导致的失效不在维护承诺内。

## 许可协议

本项目以 **GNU Affero General Public License v3.0** 发布，全文见 [LICENSE](LICENSE)。

界面组件来自 [Folia](https://github.com/furry-maimai-fork/folia-major)，Folia 同样以 AGPL-3.0 发布；原生壳、桥接代码和 WebView 外壳也按 AGPL-3.0 提供。分发修改版或通过网络提供服务时，请按协议一并提供对应源代码。

## 说明

- `app/src/main/assets/webui` 是前端构建产物，已在 `.gitignore` 里；克隆后先跑 `npm run build`。
- 需要 Android SDK（compileSdk 36）与 JDK 17。
- 原版 Folia 的仓库与版权归其作者；本仓库只做 Lite 的壳与原生桥。

<div align="center">

上游：[folia-lite](https://github.com/furry-maimai-fork/folia-lite) · [folia-major](https://github.com/furry-maimai-fork/folia-major)

</div>
