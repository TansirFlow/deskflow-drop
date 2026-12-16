# DeskFlow Drop (Tauri) 0.2.4

修复 0.2.3 拖拽悬浮窗与接收通知相关的两个问题。

## 修复

- **Windows 拖拽发送后应用退出**
  - 修复主窗口隐藏到托盘时，悬浮窗自动关闭后成为最后一个窗口并触发应用退出的问题；现在关闭悬浮窗不会再结束托盘进程。
- **macOS 拖拽悬浮窗误触发与常驻**
  - 拖拽检测新增拖拽粘贴板变更判定：仅当按下鼠标期间拖拽粘贴板发生更新且内容为文件类型时才弹出，避免粘贴板残留的文件类型导致选取文字、普通拖动或点击也触发悬浮窗。
  - 悬浮窗仍在拖拽结束后自动关闭。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.2.4_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.2.4_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.2.4_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.2.4.txt` 中列出了三个安装包的 SHA-256。
