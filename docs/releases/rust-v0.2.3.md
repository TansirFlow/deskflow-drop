# DeskFlow Drop (Tauri) 0.2.3

拖拽即发送与接收通知：从访达/资源管理器拖动文件时在托盘附近弹出接收窗，接收完成后弹出可点击通知。

## 新增

- **托盘附近的拖拽悬浮窗（macOS / Windows）**
  - 在访达（macOS）或资源管理器（Windows）拖动文件时，自动在托盘/菜单栏图标附近弹出一个无边框悬浮窗。
  - 将文件拖入悬浮窗松手，即加入发送队列开始传输；松手后悬浮窗自动关闭。
  - 未连接设备或发送失败时在悬浮窗内提示，点击悬浮窗可打开主界面。
  - Windows 通过系统拖拽窗口（`SysDragImage`）检测；macOS 通过拖拽粘贴板与鼠标按键状态检测。
- **接收完成系统通知**
  - 成功接收并保存文件后弹出系统通知，显示文件名与大小。
  - 点击通知直接打开 DeskFlow Drop 主界面（托盘隐藏状态也可唤起）。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.2.3_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.2.3_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.2.3_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.2.3.txt` 中列出了三个安装包的 SHA-256。
