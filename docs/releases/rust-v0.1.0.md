# DeskFlow Drop (Tauri) 0.1.0

首个 Tauri 2 + Rust 版本，替代 Electron 实现；界面复用原有 HTML/CSS/JS。

## 新版本特点

- **体积与内存大幅下降**：macOS DMG 约 3 MB（Electron 版约 117 MB），应用主进程物理占用约 30 MB
- **SSH 管理**：主机增删改/排序、导入导出、私钥/agent、跳板机、known_hosts、自动连接；监控 CPU/内存/磁盘/温度/GPU/功率/GPU 进程；CPU 详情弹窗按需采样；内存条 SMBIOS/EDAC 详情；端口转发与快速转发
- **文件传输**：局域网 UDP 发现、双向配对、拖入或选择文件发送、流式传输、中文文件名、重名编号、SHA-256 校验、发送队列与取消
- **历史与告警**：分钟级历史保留 7 天；CPU/内存/磁盘/温度/离线告警；系统通知、Webhook、SMTP
- **局域网 Web 面板**：只读查看主机指标、历史与详情
- **更新器**：默认跟随系统代理（macOS/Windows 系统代理与 `HTTP(S)_PROXY`），支持手动 HTTP/SOCKS5 代理，只识别 `rust-v*` 发布
- **托盘与单实例**：关闭/最小化收起到托盘，托盘菜单显示主界面或退出

## 已知差异

- 拖出文件到访达/资源管理器：暂改为在访达/资源管理器中定位文件
- 告警的真实 SMTP/Webhook 投递需要按自己的配置验证

## 安装包

- **macOS（Apple Silicon）**：`DeskFlow.Drop_0.1.0_aarch64.dmg`
- **Windows x64**：`DeskFlow.Drop_0.1.0_x64-setup.exe`
- **Windows arm64**：`DeskFlow.Drop_0.1.0_arm64-setup.exe`

安装包未做代码签名，macOS 首次打开如被拦截，请在「系统设置 → 隐私与安全性」中允许；Windows SmartScreen 提示时选择“仍要运行”。

## 校验

`SHA256SUMS-0.1.0.txt` 中列出了三个安装包的 SHA-256。
