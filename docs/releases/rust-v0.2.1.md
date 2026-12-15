# DeskFlow Drop (Tauri) 0.2.1

优化关闭 / 最小化到托盘时的内存占用。

## 优化

- **关闭或最小化到托盘时销毁 WebView 窗口**：不再只是隐藏窗口，而是关闭并销毁主窗口，让系统 WebView 渲染进程退出；托盘图标、SSH 监控、文件传输、Web 监控和文件剪贴板服务继续在后台运行。
- 通过托盘图标、托盘菜单、二次启动应用或 macOS Dock 重新打开时，按需重建窗口并恢复：
  - 上次的窗口尺寸、位置与最大化状态（若原显示器已不存在则回到默认位置）；
  - 上次所在的页面（文件传输 / SSH 管理 / 记事本）以及选中的 SSH 主机。
- macOS 最小化（黄色按钮）也会触发销毁；Cmd+Q 与托盘「退出」仍会正常退出应用并停止后台服务。
- 实测 macOS 0.2.0 托盘常驻时总物理内存约 244 MB，其中 WebContent 约 146 MB；销毁窗口后 WebContent 退出，托盘常驻约 100 MB（主进程 + WebKit GPU/Networking 辅助进程），重新打开时恢复窗口。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.2.1_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.2.1_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.2.1_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.2.1.txt` 中列出了三个安装包的 SHA-256。
