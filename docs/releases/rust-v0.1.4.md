# DeskFlow Drop (Tauri) 0.1.4

修复检查更新时出现 `HTTP 403` 的问题。

## 修复

- **GitHub API 未认证限流**：0.1.3 及之前的更新检查只请求 GitHub REST API；当代理出口 IP 被共享、60 次/小时的未认证配额用尽时，GitHub 会返回 `HTTP 403`，界面提示「检查更新失败：HTTP 403」。
- 现在更新检查先尝试 GitHub API；一旦 API 不可用或返回 403/429，会**自动回退到无需 API 配额的发布通道**：
  - 从 `https://github.com/TansirFlow/deskflow-drop/releases.atom` 读取并选取最新的 `rust-v*` 版本；
  - 从该版本的 `expanded_assets` 页面解析安装包名称、大小与页面内嵌的 SHA-256；
  - 下载地址仍走 GitHub Release 资产直链，下载完成后校验 SHA-256；若 `SHA256SUMS-*.txt` 可访问则仍以清单校验。
- 更新器仍然默认跟随系统代理，手动代理与直连设置不变。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.1.4_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.1.4_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.1.4_arm64-setup.exe`

0.1.2/0.1.3 若当前无法在应用内检查更新，请先手动安装本版本；之后的版本检查将不再受 API 限流影响。

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.1.4.txt` 中列出了三个安装包的 SHA-256。
