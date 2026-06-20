# clash-cli

管理 Clash 订阅配置和 mihomo 代理的命令行工具。

## 前置依赖

- [mihomo](https://github.com/MetaCubeX/mihomo) — 必须安装在 PATH 中
- [fzf](https://github.com/junegunn/fzf) — `switch` 命令需要

## 安装

### 从 npm 安装

```bash
npm install -g @ryucode/clash-cli
```

### 从源码构建

```bash
git clone https://github.com/ryucode/clash-cli.git
cd clash-cli
npm install
npm run build
npm install -g .
```

## 使用

### 1. 配置管理

**添加订阅配置：**
```bash
clash-cli config add https://example.com/subscription-url
```
从 URL 下载 YAML 配置并保存。

**列出所有配置：**
```bash
clash-cli config list
```

**切换到指定配置：**
```bash
clash-cli config use <name|id>
```
如果代理正在运行，会自动重启使用新配置。

**删除配置：**
```bash
clash-cli config delete <id>
```

### 2. 代理控制

**启动代理：**
```bash
clash-cli proxy start [name|id]
```
不指定参数则使用上次使用的配置。

**停止代理：**
```bash
clash-cli proxy stop
```

### 3. 切换节点

```bash
clash-cli switch
```
通过 fzf 交互式选择代理节点并切换。

## 数据目录

配置存储在 `~/.config/ryucode/clash-cli/`，可通过 `CLASH_CLI_HOME` 环境变量覆盖。