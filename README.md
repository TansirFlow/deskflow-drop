# DeskFlow Drop

一个面向 Windows 与 macOS 的局域网拖拽传文件工具。两台电脑都运行它之后，选择对方设备并填入配对码，即可把文件拖进窗口直接发送；接收完成的文件还能从记录中拖进 Finder 或 Windows 资源管理器。配合 [DeskFlow](https://github.com/deskflow/deskflow) 的键鼠跨屏共享，一套鼠标键盘控制两台电脑，文件直接拖过去，来回流转很顺手。

从 1.1 版本开始，应用还提供 SSH 管理页：添加 Linux 主机、查看 CPU / GPU / 内存，并维护本地 `-L` 与远程 `-R` 端口转发。

DeskFlow 可以继续同时运行。本工具不读取 DeskFlow 的配置，也不控制键鼠，只使用同一个局域网完成设备发现和点对点传输。

## 和 DeskFlow 一起用

[DeskFlow](https://github.com/deskflow/deskflow) 解决“一套键鼠控制两台电脑”，DeskFlow Drop 解决“文件在两边来回走”。两者同时运行、互不冲突，组合起来两台机器用起来接近一台：

1. 用 DeskFlow 把 Windows 和 macOS 的鼠标键盘串起来，光标可以从一块屏幕直接移到另一块。
2. 两台电脑都打开 DeskFlow Drop，完成一次配对码连接。
3. 把文件拖进 DeskFlow Drop 窗口即可发送；接收完成后，还能把传输记录拖到 Finder 或资源管理器。

文件传输不经过 DeskFlow，也不依赖它的配置。即使没有启用 DeskFlow，DeskFlow Drop 仍然可以独立使用。

## 已实现

- 拖入一个或多个文件立即发送。
- 局域网 UDP 自动发现设备，也可手动填写 IPv4 地址。
- 20 位配对码验证，未配对设备不能上传。
- 原始 HTTP 流式上传，不全量载入内存，适合大文件。
- 实时进度、速度、剩余时间、取消发送。
- 自动保存到接收目录，同名文件自动添加 `(1)`、`(2)`。
- 中断传输自动清理 `.part` 临时文件。
- 接收完成后可从应用内拖出到 Finder / 资源管理器，也可点“定位”。
- SSH 主机管理：私钥 / ssh-agent 登录，支持经跳板机连接，CPU、内存、NVIDIA GPU 实时监控。
- 端口转发：本地 `-L`、远程 `-R`，支持自动启动与运行状态。
- 常驻系统托盘：关闭或最小化窗口后继续在后台运行。
- macOS 与 Windows 应用图标及安装包配置。

## 在两台电脑上运行

需要 Node.js 20 或更高版本。

```bash
npm install
npm start
```

Windows 如果下载 Electron 超时，可在 PowerShell 中设置镜像后安装：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
npm install
npm start
```

## 配对与传输

1. 两台电脑都打开 DeskFlow Drop，并连接同一个路由器或交换机。
2. 在任意一台电脑点击右上角“连接设备”。
3. 选择自动发现的另一台电脑；如果没有出现，点击“手动填写 IP”，输入对方的 IPv4 地址。
4. 把对方窗口里的 20 位配对码填进来，点击“连接并开始传输”。
5. 把文件拖进中间窗口。接收方可在“接收位置”中更改保存目录。
6. 接收完成后，拖动传输记录到 Finder / 资源管理器；或者点击“定位”。

只要发送端填写了接收端的配对码，发送端就可以上传。若希望两边都能主动向对方发送，请在两台电脑上分别完成一次连接。

## SSH 管理

SSH 功能调用系统自带的 OpenSSH 客户端，不需要额外安装运行期依赖。

- macOS 自带 `/usr/bin/ssh`。
- Windows 10/11 通常已安装 OpenSSH 客户端；如果没有，请在“设置 → 应用 → 可选功能”中添加“OpenSSH 客户端”。

### 添加主机

1. 切到“SSH 管理”，点击“添加”。
2. 填写名称、主机地址、端口和用户名；主机地址也可以直接填 `~/.ssh/config` 里的别名。
3. 需要经跳板机访问时，在“跳板机”中填写 `[user@]host[:port]`，连接时会以 `ssh -J` 方式经过该跳板机。跳板机自身使用 ssh-agent、默认密钥或 `~/.ssh/config` 中的配置认证。
4. 认证方式选择“私钥文件”或“ssh-agent”。私钥只保存路径，应用不保存密码或口令。
5. 加密私钥请先在终端用 `ssh-add` 加载；否则非交互连接无法输入口令。
6. 可以先点“测试连接”，确认密钥、端口和主机指纹都正常，再保存。

首次连接采用 TOFU：应用会把主机密钥记录到自己的 `known_hosts`，不会修改用户的 `~/.ssh/known_hosts`。如果服务器主机密钥发生变化，连接会被拒绝；确认服务器身份后，可在主机详情里点“重置主机指纹”。

### 监控

连接主机后，应用每 3 秒通过一条持久 SSH 连接读取远端指标：

- CPU 使用率、核心数、load average；
- 内存已用 / 总量；
- NVIDIA GPU 每张卡的利用率（计算核心）与显存占用，均带进度条和数值，并显示温度（需要远端有 `nvidia-smi`）。

目前已支持 Linux 的 `/proc` 指标；其他系统会显示“不支持”的提示。

### 托盘与后台运行

应用常驻系统托盘（macOS 菜单栏 / Windows 通知区域）。点击托盘图标可以重新打开窗口，右键菜单可以退出。点最小化或关闭窗口时，应用会收起到托盘继续运行，文件传输和 SSH 监控不会中断；只有从托盘菜单选择“退出 DeskFlow Drop”才会真正结束进程。

### 端口转发

每条规则可以选择：

- **本地 `-L`**：在本机监听端口，访问远端的服务。例如 `127.0.0.1:8888 → 127.0.0.1:8888`，用来打开远端 Jupyter。
- **远程 `-R`**：在远端监听端口，把流量转回本机。例如 `127.0.0.1:6006 → 127.0.0.1:6006`，用来让远端访问本机 TensorBoard。

规则会持久化；勾选“主机连接后自动启动”后，主机上线时会自动建立对应转发。端口被占用、远端禁止转发等错误会显示在规则行内。

## 打包

### macOS

```bash
npm run icon
npm run dist:mac
```

产物在 `release/`，包含 Apple Silicon 与 Intel 版本的 DMG。当前未配置 Apple 开发者签名，首次打开可能出现安全提示，可在“系统设置 → 隐私与安全性”中选择“仍要打开”。

如果 `electron-builder` 在当前环境卡住，可用官方 Electron 应用包结构生成当前架构的 DMG：

```bash
npm run dist:mac:manual
```

### Windows

建议在 Windows 电脑上执行：

```bash
npm run icon
npm run dist:win
```

产物在 `release/`，包含 x64 与 ARM64 版本的 NSIS 安装程序，文件名分别带 `-x64` 和 `-arm64`，不会互相覆盖。当前配置没有代码签名证书，首次运行可能出现 Windows SmartScreen 提示。

也可以把两种架构构建到独立目录，避免更新元数据等文件互相覆盖：

```bash
npm run dist:win:x64
npm run dist:win:arm64
```

产物分别位于 `release/x64/` 和 `release/arm64/`。

### Linux

```bash
npm run icon
npm run dist:linux
```

产物在 `release/`，为 AppImage。

## 防火墙与端口

- UDP `47821`：设备发现。
- TCP `47822`：配对验证与文件上传。

Windows 第一次启动时请允许应用访问“专用网络”。如果自动发现失败但 TCP 连接正常，应用仍可通过手动 IP 连接。UDP 被防火墙阻止不会阻止手动 IP 传输。

## 数据与安全

- 文件只在两台电脑之间直传，不经过云端或第三方服务。
- 配对码保存在本机应用数据目录中，不会在 UDP 发现广播里发送。
- 接收目录默认是 `下载/DeskFlow Drop`。
- 局域网传输使用 HTTP，不加密。请在可信的家庭或办公局域网使用，不要暴露到公网。
- 不支持断点续传；中断后需要重新发送。
- 文件夹请先压缩；每次上传一个文件，可连续排队多个文件。
- 单文件上限为 10 TB。
- SSH 认证只支持私钥或 ssh-agent，不保存密码和口令；SSH 主机指纹保存在应用自己的 `known_hosts` 中。
- SSH 指标和转发的网络流量由系统 `ssh` 客户端处理，不经过任何第三方服务。

## 开发验证

```bash
npm test
npm run smoke
```

- `npm test`：文件名安全、配对码、双进程真实上传、中文文件名、同名文件处理、未授权请求，以及 SSH 指标解析和参数构造。
- `npm run smoke`：启动真实 Electron 窗口，检查主界面、配对弹窗、SSH 页与添加主机弹窗、渲染进程错误，并生成截图到 `.artifacts/`。

## 代码结构

```text
main/
  main.js          Electron 窗口、IPC、传输记录
  network.js       UDP 发现、配对验证、流式上传与落盘
  ssh.js           SSH 连接、指标轮询、自动重连、端口转发
  ssh-metrics.js   /proc 与 nvidia-smi 解析、SSH 参数构造
  config.js        本机配置与配对码
  preload.js       安全的渲染进程接口
renderer/
  index.html       应用界面
  styles.css       跨平台视觉样式
  app.js           拖放、配对、SSH 主机与转发交互
common/
  utils.js         文件名安全与格式化工具
test/              自动化测试
scripts/           图标生成与 Electron 界面冒烟测试
```
