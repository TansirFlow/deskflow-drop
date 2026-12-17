# DeskFlow Drop · Tauri

Tauri 2 + Rust 实现，前端复用 Electron 版的 HTML/CSS/JS，`ui/bridge.js` 把原来的 `window.deskflow` API 映射到 Tauri 命令与事件。

## 结构

- `src-tauri/`：Rust 后端
  - `config.rs`：配置存储、Alert/TempTheme 规范化
  - `ssh_client.rs` / `ssh_metrics.rs` / `ssh.rs`：内嵌 SSH（russh，不依赖系统 `ssh` 命令）、主机/转发、指标采集解析、内存/CPU 详情、known_hosts
  - `network.rs`：UDP 发现、配对、HTTP 接收、发送队列、进度与 SHA-256 校验，以及文件剪贴板清单/按需流式接口
  - `clipboard.rs` / `clipboard_mac.rs` / `clipboard_win.rs` / `webdav.rs`：跨电脑文件复制粘贴（复制只同步清单，粘贴时按需流式传输；Windows 使用 OLE 虚拟文件剪贴板，macOS 使用隐藏 WebDAV 挂载 + Finder 文件 URL）
  - `history.rs` / `alerts.rs` / `notifier.rs`：7 天分钟级历史、阈值告警、系统通知/Webhook/SMTP
  - `web_monitor.rs`：局域网只读 Web 面板（静态资源内嵌）
  - `updater.rs`：GitHub Release 检查、代理、下载与校验（只识别 `rust-v*` 标签）
  - `drop_popup.rs`：macOS/Windows 全局文件拖拽检测，在托盘附近弹出临时接收窗并接收拖入文件
  - `main.rs`：窗口、托盘、单实例、命令注册、接收完成通知与点击打开主界面
- `ui/`：Web 前端（来自 `electron/renderer`，加 `bridge.js` 与 Tauri 拖入事件）
- `web/`：Web 面板静态资源（编译时嵌入 `web_monitor.rs`）
- `src-tauri/icons/`：打包图标与托盘图标

## 运行与打包

需要 Rust stable 与 Node（仅用于 Tauri CLI）。本机（迁移开发机）工具链位于仓库 `.runtime/toolchain`：

```bash
export RUSTUP_HOME="$PWD/../../.runtime/toolchain/rustup"
export CARGO_HOME="$PWD/../../.runtime/toolchain/cargo"
export PATH="$CARGO_HOME/bin:$PATH"
cd ../..
cd rust
npm install
npm run dev          # tauri dev
npm run build        # tauri build：生成 .app 与 DMG
cargo test --manifest-path src-tauri/Cargo.toml
```

产物示例（0.2.5，macOS arm64）：

- `src-tauri/target/release/bundle/macos/DeskFlow Drop.app`（约 22 MB）
- `src-tauri/target/release/bundle/dmg/DeskFlow Drop_0.2.5_aarch64.dmg`（约 3 MB）

## 已迁移

- 配置存储、记事本、温度配色、每行显卡数量、告警设置与测试通知
- SSH 主机增删改/排序/导入导出、私钥选择、测试连接、自动连接
- SSH 监控（汇总 CPU/内存/磁盘/温度/GPU/功率/GPU 进程及进程 SM 占用）、CPU 详情与按需详情流、内存条详情、转发规则 CRUD/启停/快速转发（端口自动 +1 探测）
- 设备发现、配对（双向）、文件收发、队列/取消/进度、中文文件名、SHA-256 校验、接收目录选择与打开
- 跨电脑文件复制粘贴（Windows / macOS 双端均可作为源和接收端）：复制文件/文件夹只发送清单，另一台电脑粘贴时再按需流式拉取内容；支持多文件、嵌套目录与中文文件名
- 拖拽悬浮窗：macOS/Windows 上从访达/资源管理器拖动文件时，在托盘/菜单栏图标附近弹出接收窗，松手即加入发送队列；接收文件完成后弹出系统通知，点击通知打开应用
- 历史记录（分钟聚合、7 天、JSON 持久化）、告警引擎与系统通知/Webhook/SMTP
- 局域网 Web 只读面板（与 Electron 版同一套页面）
- 更新检查/下载/校验/代理、托盘（显示/退出）、关闭与最小化到托盘、单实例、Dock 显隐

- 更新器默认「跟随系统」：macOS/Windows 读取系统代理设置，同时支持 `HTTPS_PROXY`/`HTTP_PROXY` 环境变量；可选手动 `http://` 或 `socks5://` 代理

## 发布

推送 `rust-v*` 标签（例如 `rust-v0.1.0`）会触发 `.github/workflows/release-tauri.yml`：checks（Linux 单测 + 版本校验）→ macOS arm64 DMG → Windows x64/arm64 NSIS → 发布 Release 并生成 `SHA256SUMS-<version>.txt`。`workflow_dispatch` 只构建不发布。

更新器只识别 `rust-v*` 标签的 Release，因此 `v1.12.0` 这类 Electron 发布不会被 Tauri 版误装。

## 已知差异 / 待办

- 拖出文件到访达/资源管理器：Tauri/WebView 没有 Electron `startDrag` 的等价能力，目前拖出时改为在访达/资源管理器中定位文件（`folder_reveal`）；输入拖拽已通过 Tauri drag-drop 事件实现
