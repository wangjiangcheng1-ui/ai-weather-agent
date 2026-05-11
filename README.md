# 天气查询 Agent

这是一个 Spring Boot 版本的天气查询 Agent。

核心流程：

1. 大模型识别用户问题里的城市、时间和天气意图。
2. 后端校验输入长度、天气意图、城市歧义和可查询时间范围。
3. 后端强制调用天气工具查询真实数据。
4. 大模型只能基于工具结果整理自然语言回复，不能编造天气。

当前业务限制：

- 只回答天气、温度、降雨、风力、空气质量、湿度、天气预报和基于天气的生活建议。
- 只支持今天到未来 7 天，不支持历史天气和长期精确预测。
- 城市缺失、地点歧义、无效地点会先追问或提示用户修正。
- 用户输入最多 300 个字符。
- 多轮对话会保留上一轮城市和时间，用于“那明天呢”“那广州呢”这类追问。

## 配置大模型

支持 OpenAI-compatible Chat Completions 接口：

```powershell
$env:LLM_BASE_URL="https://api.openai.com/v1"
$env:LLM_API_KEY="你的 API Key"
$env:LLM_MODEL="gpt-4o-mini"
```

也可以换成 DeepSeek、通义千问等兼容接口：

```powershell
$env:LLM_BASE_URL="https://api.deepseek.com/v1"
$env:LLM_API_KEY="你的 API Key"
$env:LLM_MODEL="deepseek-chat"
```

## 快速启动

```powershell
.\scripts\start-weather-agent.ps1
```

可选参数：

```powershell
.\scripts\start-weather-agent.ps1 `
  -BaseUrl "https://api.deepseek.com/v1" `
  -Model "deepseek-chat"
```

访问：

```text
http://localhost:8080
```

如果没有配置 `LLM_API_KEY`，系统会提示需要配置大模型，不再使用规则解析兜底。
