# AURA NODE 统一品牌资产包

本目录包含可直接复用到任意 Web、PWA、桌面端（Tauri / Electron）、文档与设计工具的全套 **AURA NODE** 图标与 SVG Logo 资产，遵循开源社区推崇的 **Evil Martians 现代极简 Favicon 方案**（6 个核心文件覆盖 99% 场景）。

## 文件清单

| 文件 | 尺寸 / 类型 | 用途 |
| :--- | :--- | :--- |
| `favicon.svg` | 矢量 SVG | 现代浏览器标签页图标（内置深浅色 `@media (prefers-color-scheme: dark)` 自适应） |
| `favicon.ico` | 16/32/48 多层 ICO | 旧版浏览器兜底与 Windows 桌面快捷方式 |
| `apple-touch-icon.png` | 180×180 不透明 PNG | iOS / iPadOS 添加到主屏幕 |
| `icon-192.png` | 192×192 PNG | PWA / Android 标准图标 |
| `icon-512.png` | 512×512 PNG | PWA 启动屏 / 高分应用图标 |
| `icon-maskable-512.png` | 512×512 不透明安全区 PNG | Android 自适应圆/方裁切图标（主体位于中心 64% 安全区） |
| `manifest.webmanifest` | JSON | Web App Manifest 配置 |
| `logo-mark.svg` | 矢量 SVG | 纯图形透明底 Logo（用于导航栏、加载页、卡片） |
| `logo-lockup-light.svg` | 矢量 SVG | 浅色底横版图文组合 `AURA NODE` |
| `logo-lockup-dark.svg` | 矢量 SVG | 深色底横版图文组合 `AURA NODE` |
| `logo-monochrome.svg` | 矢量 SVG | 单色 `currentColor` 徽标（水印 / 页脚 / 工具栏） |
| `aura-node-mark-512.png` | 512×512 透明底 PNG | PPT / 文档 / 社交头像 |
| `aura-node-light-512.png` | 512×512 浅色圆角 PNG | 浅色场景展示图 |

## 品牌色板

- **Aura Violet**：`#816CF8`
- **Orbital Indigo**：`#7680F9`
- **Node Purple**：`#7C6AF6`
- **Horizon Blue**：`#48B5F9`
- **Core Cyan**：`#10D6F2`
- **Deep Space Base**：`#0B1020`

## 快速接入任意网站

将 `favicon.ico`、`favicon.svg`、`apple-touch-icon.png`、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`、`manifest.webmanifest` 复制到目标项目的 `public/`（或 `static/`）目录，在 `<head>` 中加入：

```html
<link rel="icon" href="/favicon.ico" sizes="32x32" />
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<link rel="manifest" href="/manifest.webmanifest" />
<meta name="theme-color" content="#0b1020" media="(prefers-color-scheme: dark)" />
<meta name="theme-color" content="#f4f6fb" media="(prefers-color-scheme: light)" />
```

## 重新生成

```bash
python scripts/generate_brand_icons.py
```
