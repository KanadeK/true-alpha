<div align="center">
  <img src="public/logo.svg" width="82" height="82" alt="TrueAlpha 标志" />
  <h1>TrueAlpha</h1>
  <p><strong>在浏览器本地检查 PNG 素材是否真正透明。</strong></p>
  <p>
    <a href="https://kanadek.github.io/true-alpha/"><strong>在线演示</strong></a>
    ·
    <a href="README.md">English</a>
  </p>
  <p>
    <a href="https://github.com/KanadeK/true-alpha/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/KanadeK/true-alpha/actions/workflows/ci.yml/badge.svg" /></a>
    <a href="https://github.com/KanadeK/true-alpha/actions/workflows/pages.yml"><img alt="GitHub Pages" src="https://github.com/KanadeK/true-alpha/actions/workflows/pages.yml/badge.svg" /></a>
    <a href="LICENSE"><img alt="MITNC-1.0" src="https://img.shields.io/badge/license-MITNC--1.0-4c8b62" /></a>
    <a href="https://github.com/KanadeK/true-alpha/releases/tag/v0.1.0"><img alt="Release v0.1.0" src="https://img.shields.io/badge/release-v0.1.0-4c8b62" /></a>
  </p>
</div>

![TrueAlpha 操作演示](public/hero.gif)

## 为什么需要 TrueAlpha

文件扩展名是 PNG，并不代表素材真的含有可用透明度。图片可能完全不透明、带有未使用的 Alpha 通道、保留白色或灰色底，或者把透明棋盘格直接烘焙进像素。TrueAlpha 同时检查 PNG 文件结构和解码后的 Alpha 像素，让问题在进入游戏、构建流程或设计交付前暴露出来。

TrueAlpha 完全在浏览器中运行。图片不会上传，不需要账号，也没有远程分析 API。

## 功能

- 支持文件选择和拖放批量导入，并检查重复、大小、格式和批量上限。
- 检查 PNG Signature、IHDR、位深、颜色类型、Alpha 通道和 `tRNS`。
- 精确统计完全透明、半透明和完全不透明像素。
- 计算内容边界框、透明边距、边缘占用率、四角样本和边界主要颜色。
- 保守检测疑似纯色背景和烘焙棋盘格，提供置信度和原因。
- 支持白、黑、中灰、红、绿、蓝和棋盘格预览背景。
- 支持适应窗口、原始尺寸、缩放、内容边界框和透明边距辅助线。
- 支持搜索、筛选、排序、重新检测、删除和清空。
- 导出不含原图片内容的 JSON 和 CSV 报告。
- 无损裁切透明空白，可保留 0、2、4、8 或 16 像素边距。
- 英文和简体中文界面，跟随系统深色模式并支持手动切换。
- 使用 Web Worker 分析图片，避免大图长时间占用主界面线程。

## 在线演示

仓库已包含 GitHub Pages 工作流，会部署每一次对 `main` 分支的推送。在线版本可直接访问 [kanadek.github.io/true-alpha](https://kanadek.github.io/true-alpha/)。

本地运行：

```bash
npm install
npm run dev
```

## 界面截图

### 桌面工作区

![TrueAlpha 桌面界面](public/screenshots/main-interface.png)

### 批量检测

![TrueAlpha 批量结果](public/screenshots/batch-analysis.png)

### 详情预览

![TrueAlpha 多背景详情预览](public/screenshots/detail-preview.png)

## 工作原理

1. 从原始 `ArrayBuffer` 校验 PNG Signature，并读取 IHDR 和透明度相关数据块。
2. 在支持的浏览器中，由 Worker 使用 `createImageBitmap` 和 `OffscreenCanvas` 解码 RGBA 像素。
3. 分析引擎统计 Alpha、计算非透明内容范围、采样边缘和四角，并运行保守的背景启发式检测。
4. 界面展示多个独立标签，不把每张图片强行压缩成单一结论。

文件结构判断不会只依赖扩展名或 Canvas 输出。

## 检测规则

| 标签                           | 含义                                               |
| ------------------------------ | -------------------------------------------------- |
| `REAL_TRANSPARENCY`            | 至少一个像素的 Alpha 小于 255。                    |
| `FULL_TRANSPARENCY_PRESENT`    | 至少一个像素的 Alpha 等于 0。                      |
| `ALPHA_CHANNEL_UNUSED`         | 文件结构支持透明度，但解码后所有像素均不透明。     |
| `FULLY_OPAQUE`                 | 没有透明或半透明像素。                             |
| `SEMI_TRANSPARENT_PIXELS`      | 至少一个像素的 Alpha 在 1 到 254 之间。            |
| `EDGE_CONTENT`                 | 外边缘有较高比例的非透明内容。                     |
| `TRANSPARENT_PADDING`          | 内容边界外存在明显透明空白。                       |
| `SUSPECTED_SOLID_BACKGROUND`   | 不透明边缘和四角被低方差的单一颜色主导。           |
| `SUSPECTED_BAKED_CHECKERBOARD` | 边界附近两种接近的浅色或灰色呈棋盘状周期重复。     |
| `CLEAN_ASSET`                  | 存在真实透明像素，且没有明显纯色背景或棋盘格风险。 |

纯色背景和烘焙棋盘格属于启发式判断。界面始终标注“疑似”，同时展示置信度和原因，可能存在误报。半透明像素不一定是错误，抗锯齿、柔和边缘、发光和阴影通常需要半透明像素。

## 隐私

- 原文件只保留在浏览器内存中。
- 所有分析均在浏览器本地完成。
- 没有服务器、数据库、账号、遥测接口或外部图片 API。
- 报告只包含测量结果和文件名，不包含原图片字节或 data URL。
- 正式应用不会发起图片上传请求。

## 本地开发

需要 Node.js 22 或更高版本和 npm。

```bash
npm install
npm run dev
npm run lint
npm run typecheck
npm run test
npm run test:e2e
```

测试素材均由仓库脚本生成，不使用第三方图片：

```bash
npm run fixtures
```

## 构建

```bash
npm run build
npm run preview
npm run release:archive
```

生产文件输出到 `dist/`。发布命令会创建 `true-alpha-v0.1.0-static.zip`，其中包含静态站点和部署说明。GitHub Actions 构建时会自动使用适配项目 Pages 的 `/true-alpha/` Vite base 路径。

## 路线图

- WebP 和 AVIF 透明度检测。
- CLI 与可复用 npm 包。
- Godot、Unity 和 GitHub Action 素材验收集成。

以上仅为路线图，不包含在 v0.1.0 中。

## 参与贡献

欢迎提交问题和范围明确的 Pull Request。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 已知限制

- 纯色背景和棋盘格检测属于启发式判断，无法保证视觉解释百分之百正确。
- 普通像素画、纺织纹理、网格或刻意设计的纯色边框可能与风险模式相似。
- 单个 PNG 上限为 25 MB，每批最多 100 个文件；单图解码像素上限为 3200 万，以控制浏览器内存占用。
- 虽然分析通常在 Worker 中执行，超大图片仍受浏览器解码与 Canvas 尺寸限制。
- 带颜色管理信息的 PNG 在不同浏览器中的解码结果可能存在差异。
- TrueAlpha 只检查和裁切 PNG，不是背景移除或复杂图片编辑工具。
- v0.1.0 不进行 APNG 逐帧分析。

## 许可证

[MITNC-1.0](LICENSE) © 2026 TrueAlpha contributors.
