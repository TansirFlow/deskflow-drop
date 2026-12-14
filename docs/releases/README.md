# 发布说明

发布说明按标签命名存放，例如 `docs/releases/v1.9.0.md`。

推送 `v1.9.0` 标签后，`.github/workflows/release.yml` 会自动读取该文件作为 Release 正文；文件不存在时使用 GitHub 自动生成的说明。发布前请确认 `package.json` 的 `version` 与标签一致。
