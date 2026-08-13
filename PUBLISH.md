# 📸 dsh-tool-describe-image — 让 DeepSeek 看懂图片

DeepSeek 是纯文本模型，不能直接看图片？这个 DSH 插件帮你解决：**粘贴图片自动转成文字描述**，模型就能"看见"了。

## 它能做什么

| 用法 | 效果 |
| --- | --- |
| **粘贴即识别**（Web） | 截图/图片 `Ctrl+V` 粘贴到输入框 → 自动识别 → 文字描述填入输入框 → 回车发送 |
| **`describe_image` 工具** | 告诉模型"描述一下 xxx.png"，模型自动调工具读取并描述 |

底层调用阿里云百炼（DashScope）的 qwen-vl 视觉模型，识别质量高，支持 PNG / JPG / WebP / GIF。

## 安装（两条命令）

```sh
npm install -g dsh-tool-describe-image
dsh plugin --profile web add dsh-tool-describe-image
```

## 配置（一条命令）

需要阿里云百炼的 API Key（[百炼控制台](https://bailian.console.aliyun.com/)免费开通）：

```powershell
$env:DASHSCOPE_API_KEY = "sk-你的key"
```

> 推荐写进 `~/.dsh/profiles/web/.env`，以后不用每次手动设。

## 使用

```powershell
dsh web
```

然后：

1. **粘贴图片**：任意截图 `Ctrl+C` → 输入框 `Ctrl+V` → 看到"正在识别图片…" → 文字自动填入 → 回车
2. **按路径描述**：对模型说 `描述一下 C:\xxx\image.png`

## 常见问题

| 问题 | 解决 |
| --- | --- |
| 启动报 `DashScope API key missing` | 没配 key，见上面"配置" |
| 粘贴后没反应 | 确认装的是最新版、重启过 `dsh web` |
| 识别结果不理想 | patch 里把 `model` 换成 `qwen-vl-max` |

## 更多

- 模型默认 `qwen-vl-plus`，可在 `~/.dsh/profiles/web/cordis.patch.yml` 覆盖
- 项目地址 / 反馈：npm 包 `dsh-tool-describe-image`
- 兼容 DSH 0.1.0-rc.6+

---

**一句话安利**：DeepSeek 用户从此也能粘贴图片对话了，装上就能用。
