# DeskFlow Drop (Tauri) 0.1.1

修复 macOS 首次打开提示「已损坏」，并将 SSH 传输层改为内置实现，不再依赖系统 `ssh` 命令。

## 修复

- **macOS「已损坏」无法打开**：此前安装包只有链接器签名，`Info.plist` 与应用资源未绑定，Gatekeeper 会判定应用已损坏且「隐私与安全性」中不出现「仍要打开」。现在打包时执行完整的 ad-hoc 签名（`Info.plist` 与资源均已封闭），`codesign --verify --deep --strict` 通过。
  - macOS 首次打开如提示未验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」；如仍被隔离，可在终端执行 `xattr -dr com.apple.quarantine "/Applications/DeskFlow Drop.app"`。
- **Windows 提示找不到 ssh 命令**：应用不再调用系统 OpenSSH 客户端，Windows 无需安装或配置 OpenSSH 客户端即可使用 SSH 功能。

## 变化

- **内置 SSH 客户端（russh）**：SSH 监控、测试连接、CPU 详情、内存条详情、本地转发与远程转发全部改用内置 Rust SSH 实现。
  - 支持私钥认证与 ssh-agent 认证（macOS/Linux 通过 `SSH_AUTH_SOCK`；Windows 通过 OpenSSH Agent 命名管道，并兼容 Pageant）
  - 支持跳板机（直接通过跳板机 SSH 隧道连接，跳板机密钥同样写入应用自己的 known_hosts）
  - 保持应用独立 known_hosts 的 TOFU 首次信任与主机指纹变更检测/重置提示，不读取也不修改系统 `~/.ssh/known_hosts`
  - agent 认证在 agent 无可用身份时会回退尝试默认私钥（`~/.ssh/id_ed25519`、`id_ecdsa`、`id_rsa`）
  - 跳板机与目标连接保持 30 秒 keepalive；本地/远程转发与断线重连、取消行为保持原有界面交互
- 更新器仍只识别 `rust-v*` 标签与默认跟随系统代理。

## 安装包

- **macOS（Apple Silicon，最低 12.0）**：`DeskFlow.Drop_0.1.1_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.1.1_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.1.1_arm64-setup.exe`

Windows 安装包未做代码签名，SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.1.1.txt` 中列出了三个安装包的 SHA-256。
