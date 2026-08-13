# dsh-tool-describe-image

DSH 插件：为纯文本模型（如 DeepSeek）桥接图像理解——把图片字节交给 DashScope（百炼）qwen-vl 视觉模型，返回文字描述，模型据此推理。一个包提供两种用法：

1. **`describe_image` 工具**：模型按路径读取图片并转成文字描述（任何 surface 可用）。
2. **粘贴即识别（Web）**：在 Web 会话输入框直接粘贴图片，自动转成文字描述填入输入框——不需要文件路径，回车即可发送给模型。这是同一个包的浏览器半区，通过 `dsh.client` 声明被 Web 自动发现，**无需额外配置**。

## 为什么需要它

DSH 的 `read_image` 工具只在路由模型声明 `image` 输入时放行；DeepSeek 官方适配器是纯文本路由，因此 DeepSeek-only 部署中图片无法进入上下文。`describe_image` 不要求模型支持图像：图像字节只发给外部视觉模型，返回的**文字描述**作为普通 tool result（或粘贴场景下作为 draft 文本）进入会话，模型可见即已记录，无需新增会话事件。

## 安装

```sh
npm install dsh-tool-describe-image
```

通过 `--patch` 挂到现有 profile（`web` 或 `headless`）：

```sh
dsh --profile web --patch node_modules/dsh-tool-describe-image/cordis.patch.yml
```

或把包加入某个 profile bundle 的 `dsh.bundle.patch` 列表。

**Web 粘贴即识别开箱即用**：同一 patch 挂载后，client-modules 扫描到包的 `dsh.client` 声明，自动 serve 浏览器半区并注册粘贴监听；用户无需任何额外步骤。

## 配置

插件在加载时读取 API key（配置缺失即 fail loud）：

- 环境变量 `DASHSCOPE_API_KEY`（推荐），或
- 插件 `config.apiKey`。

patch 可覆盖的配置项：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `apiKey` | 无（读 `DASHSCOPE_API_KEY`） | DashScope API key |
| `model` | `qwen-vl-plus` | 视觉模型 id（`qwen-vl-plus` / `qwen-vl-max`） |
| `baseUrl` | `https://dashscope.aliyuncs.com` | DashScope 端点 |
| `prompt` | 详细描述指令 | 随图发送的指令文本 |
| `maxImageBytes` | 8 MiB | 单张图片读取上限 |
| `timeoutMs` | 60000 | HTTP 协作超时 |

示例（`cordis.patch.yml` 覆盖）：

```yaml
- insert:
    - id: describe-image
      name: 'dsh-tool-describe-image'
      config:
        model: qwen-vl-max
```

## 工具契约

- `describe_image(file_path, question?)` → `{ path, description, model }`。
- 读取走 `ctx.fs`（`resolve` → `stat` → 有界 `readBytes`），遵守沙箱与文件策略；仅接受 PNG/JPEG/WebP/GIF（magic bytes 校验，不信扩展名）。
- HTTP 调用 `redirect: 'error'`（请求携带 Bearer 凭据，拒绝被转发到其他 origin），取消遵循 `exec.signal`。
- 失败抛异常 → `isError`；成功描述为规范 JSON 值，Native 渲染为纯文本。

## 粘贴即识别（Web 浏览器半区）

Web 会话中，浏览器半区在 document 上挂 capture 阶段 paste 监听：

1. 剪贴板含图片（PNG/JPEG/WebP/GIF）时，拦截原生粘贴，阻止图片进入模型上下文（DeepSeek 不支持 image part，原生路径会被 host 门禁拒绝）；
2. 图片字节转 base64，通过 `ctx.connection.rpc` 调用 host 半区注册的 `/dsh-describe-image` RPC 通道（`authority: 'loopback'`，仅本机浏览器可达）；
3. 返回的文字描述写入 composer draft（`inputActions.setDraft`），用户确认后正常发送——以纯文本进入会话，绕过模型 image 门禁。

交互闭环：**粘贴图片 → 自动识别 → 文字填入输入框 → 回车发送**。识别失败时控制台记录原因，粘贴未被消费（原生行为保持）。

## 架构

```
┌─────────────────────────── dsh-tool-describe-image ───────────────────────────┐
│ Host 半区 (lib/index.js)            Browser 半区 (lib/client.js)             │
│  ├ describe_image 工具 (ctx.tools)   └ paste 监听 → RPC → setDraft           │
│  └ /dsh-describe-image RPC 通道       (dsh.client 声明 → client-modules 发现) │
│        ↑ 共享 rpc-contract 契约                                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

- 共享契约（`RPC_CHANNEL` / payload / value）在 `src/rpc-contract.ts`，零依赖，浏览器可内联。
- client 半区构建产物为 DSH client-module 格式（`window.__ModuleLoader__.load({ id, factory })`）。
- 用户只需要安装这一个包并挂上 patch：host 半区提供工具与 RPC，client 半区被自动发现，无需额外配置。

## 演进路线（B 阶段）

当前实现（阶段 A）在工具内直连 DashScope HTTP。后续可拆成 DSH 规范的能力 seam：

1. 新增 `llm-qwen` 适配器，在 `ctx.llm` 上 `registerAdapter`，让 qwen-vl 成为一条可选路由；
2. `describe_image` 改为通过 `ctx.llm` 请求，把视觉提供方选择交给适配器 seam，工具本身保持提供方无关。

这样视觉后端可从 DashScope 平滑切换到任何实现同一适配器契约的服务。

## 测试

所有命令都必须在**仓库根目录**（`D:\deepseek-harness`）运行——`pnpm exec` 需要那里的 package.json 解析 vitest，且 vitest 的 `root` 已锚定到插件目录，从仓库根运行即可找到测试文件。三层递进，先纯逻辑后真实 API：

```sh
cd D:\deepseek-harness

# 1. 单测（本机非沙箱环境）
pnpm exec vitest run --config plugins/dsh-tool-describe-image/vitest.config.ts

# 2. 纯逻辑冒烟（magic bytes + HTTP 构造 + 错误路径，不联网）
pnpm exec node --experimental-strip-types plugins/dsh-tool-describe-image/scripts/smoke.mjs

# 3. 真实 API（需要 DASHSCOPE_API_KEY + 一张本地图片）
$env:DASHSCOPE_API_KEY = "sk-..."
pnpm exec node --experimental-strip-types plugins/dsh-tool-describe-image/scripts/test-real.mjs C:\path\to\image.png "图里有什么？"
```

第 3 步通过后，`describeImage` 的网络链路（读文件 → base64 → 百炼 → 解析）就算端到端验证过了。

## 实际使用

### 方式 A：装进 profile（推荐，profile 是 `$DSH_HOME/profiles/<name>`）

未发布到 npm 前，用本地路径安装（`dsh plugin` 会把相对路径锚定到当前目录）：

```sh
# 从仓库根执行；<绝对路径> 或 ./plugins/... 均可
dsh plugin --profile web add D:\deepseek-harness\plugins\dsh-tool-describe-image
```

发布到 npm 后：

```sh
dsh plugin --profile web add dsh-tool-describe-image
```

`dsh plugin` 检测到包的 `dsh.bundle` 声明，会自动把它加入 `dsh.profile.bundles` 层——下次启动即生效，无需手动改 cordis.yml。

### 方式 B：临时 overlay（包需已安装在 node_modules 可解析处）

```sh
dsh --profile web --patch D:\deepseek-harness\plugins\dsh-tool-describe-image\cordis.patch.yml
```

### 启动前必须配置 API key

profile 会 fail loud 拒绝加载，除非 key 存在。二选一：

- 环境变量：`$env:DASHSCOPE_API_KEY = "sk-..."`，或写入 `~/.dsh/.env` / `~/.dsh/profiles/web/.env`（`loadLayeredEnv` 会自动加载）
- 或 patch 里显式配置：`config.apiKey: sk-...`

### 启动并在会话中使用

```sh
dsh web
```

在 Web 会话里直接说"描述一下 `C:\path\to\image.png`"或"这张图里有什么文字？"。模型看到 `describe_image` 工具（schema 已自动进入系统提示词），会调用它拿到文字描述后回答。

一次性 headless 验证（无需开 Web）：

```sh
dsh --profile headless "描述 C:\path\to\image.png 的内容"
```

### 确认已挂载

```sh
dsh --profile web --dump-config | findstr describe
```

应能看到 `describe-image` 行及其 `model` 配置。

## 开发

同样在仓库根运行：

```sh
cd D:\deepseek-harness
pnpm exec tsc --noEmit -p plugins/dsh-tool-describe-image/tsconfig.json   # 类型检查
pnpm exec node --experimental-strip-types plugins/dsh-tool-describe-image/scripts/smoke.mjs  # 纯逻辑冒烟
pnpm exec vitest run --config plugins/dsh-tool-describe-image/vitest.config.ts               # 完整单测
```
