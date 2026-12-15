# DeskFlow Drop (Tauri) 0.1.2

修复 Mac 启用系统代理时无法主动发起连接、发送文件失败的问题。

## 修复

- **Mac 主动连接与发送文件**：设备发现后的连接验证（`/api/verify`）、文件上传（`/api/upload`）与启动自动重连使用的局域网 HTTP 客户端现在强制绕过系统代理与环境代理，直接访问局域网对端。
  - 原因：开源 HTTP 客户端在启用系统代理特性后会读取 macOS/Windows 系统代理。本机运行 Clash、v2rayN 等代理工具时，发往局域网另一台电脑的请求会被代理拦截并返回空的 503，前端随后提示「对方返回了无法识别的响应」，表现就是 Mac 无法主动发起连接、Mac 发送文件失败，而 Windows（未走系统代理）正常。
  - 更新器仍然默认跟随系统代理，GitHub 检查与下载不受影响。
- 保持 0.1.1 的内置 SSH（russh，不依赖系统 `ssh`）与 macOS 完整 ad-hoc 签名修复。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.1.2_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.1.2_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.1.2_arm64-setup.exe`

macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」。Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.1.2.txt` 中列出了三个安装包的 SHA-256。
