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
git clone https://github.com/ilksese/clash-cli.git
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

### 2. 环境初始化

下载 GeoIP/GeoSite 数据库文件：

```bash
clash-cli env init                          # 从 GitHub 下载（默认）
clash-cli env init --source=jsdelivr        # 从 jsDelivr CDN 下载
clash-cli env init --source=github          # 显式指定 GitHub
```

文件已存在时自动跳过。

**导出代理环境变量（临时生效）：**
```bash
eval "$(clash-cli env proxy)"
```
执行后当前终端 `curl`、`brew` 等命令通过代理访问，关闭终端后失效。

### 3. 代理控制

**启动代理：**
```bash
clash-cli proxy start [name|id]
```
不指定参数则使用上次使用的配置。

**停止代理：**
```bash
clash-cli proxy stop
```

**查看代理状态：**
```bash
clash-cli proxy status
```

### 4. 切换出站模式

```bash
clash-cli mode                  # 交互式选择
clash-cli mode rule             # 规则模式
clash-cli mode global           # 全局模式
clash-cli mode direct           # 直连模式
```

不带参数时显示当前模式，通过数字菜单选择切换。

### 5. 切换节点

```bash
clash-cli switch
```
通过 fzf 交互式选择代理节点并切换。

### 6. 节点延迟检测

```bash
clash-cli check-nodes
```
测试所有代理节点的延迟（并发 5 个），排除策略组和内置节点。

### 7. 代理连通性测试

```bash
clash-cli test                        # 测试当前代理的连通性
clash-cli test add example.com        # 添加自定义测试域名
```
对当前代理测试内置域名（google/github/apple）和自定义域名的延迟。

### 8. 环境诊断

```bash
clash-cli doctor
```
一键检查 mihomo、配置目录、GeoIP 数据库、当前配置、代理进程、fzf 和 API 连通性。

## 数据目录

配置存储在 `~/.config/ryucode/clash-cli/`，可通过 `CLASH_CLI_HOME` 环境变量覆盖。