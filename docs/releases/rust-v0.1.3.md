# DeskFlow Drop (Tauri) 0.1.3

修复界面交互与显示细节。

## 修复与调整

- **SSH 主机列表拖动排序**：改用指针事件实现拖拽排序（拖动列表项或右侧 `⋮⋮` 手柄均可），修复在 Tauri WebView 中无法拖动的问题；拖动期间暂停列表重绘，避免指标刷新打断排序。
- **使用帮助 → 下载代理手动输入框**：修正输入框被下拉框挤压缩成异常宽度的问题，现在下拉框按内容自适应、输入框正常占据剩余宽度。
- **SSH 详情 GPU 数量**：「6 卡」这类数量文字字号从 24px 调整为 12px，弱化为次级信息。
- **SSH 详情刷新频率**：「私钥认证 · 每 N 秒刷新」中的秒数现在跟随刷新频率下拉选择实时变化，不再固定显示 3 秒。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.1.3_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.1.3_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.1.3_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.1.3.txt` 中列出了三个安装包的 SHA-256。
