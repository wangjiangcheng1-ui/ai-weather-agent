package com.example.weatheragent.service;

import com.example.weatheragent.config.AgentProperties;
import com.example.weatheragent.model.AgentContext;
import com.example.weatheragent.model.IntentResult;
import com.example.weatheragent.model.WeatherData;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.reactive.function.client.WebClient;

@Service
public class LlmClient {
  private static final String PERSONA = """
      你是天气查询助手，只处理天气、气温、降雨、风力、空气质量、湿度、天气预报和基于天气的生活建议。
      用户问天气时，必须先识别城市和时间，再由后端天气工具查询真实数据；禁止自己编造天气数据。
      如果用户请求和天气无关，或地点/时间不明确，要返回 weatherIntent=false 或保留空字段，让后端追问。
      """;

  private final AgentProperties properties;
  private final ObjectMapper objectMapper;
  private final WebClient webClient;

  public LlmClient(AgentProperties properties, ObjectMapper objectMapper, WebClient.Builder webClientBuilder) {
    this.properties = properties;
    this.objectMapper = objectMapper;
    this.webClient = webClientBuilder
        .defaultHeader(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
        .build();
  }

  public boolean isEnabled() {
    return StringUtils.hasText(properties.getLlm().getApiKey());
  }

  public IntentResult extractIntent(String userMessage, AgentContext context) {
    ensureEnabled();
    AgentContext safeContext = context == null ? AgentContext.empty() : context;

    String prompt = """
        从用户消息中提取天气查询意图，只返回 JSON，不要解释。
        字段要求：
        city: 城市中文名。无法确定或存在明显歧义时为空字符串。
        dateLabel: 今天、明天、后天、周末、未来几天等自然语言标签；无法确定默认今天。
        dateOffset: 相对今天的天数，今天=0，明天=1，后天=2，昨天=-1，无法确定默认0。
        weatherIntent: 用户是否在问天气、气温、降雨、空气质量、湿度、风力、天气预报，或基于天气的出行/穿衣/运动建议。
        reason: 简短说明。

        上下文：
        上一轮城市：%s
        上一轮时间：%s，dateOffset=%d
        是否正在等待用户补充城市：%s

        规则：
        1. “那明天呢”“周末呢”“还会下雨吗”这类追问可沿用上一轮城市。
        2. 如果上一轮正在等待城市，用户只回复城市名时，要沿用上一轮时间。
        3. “朝阳”“南山”这类歧义地点不要擅自决定城市，city 返回原词即可，让后端追问。
        4. 非天气问题 weatherIntent=false。

        用户消息：%s
        """.formatted(
        safeContext.city(),
        safeContext.dateLabel(),
        safeContext.dateOffset(),
        safeContext.waitingForCity(),
        userMessage
    );

    String content = chat(List.of(
        message("system", PERSONA),
        message("user", prompt)
    ), true);

    try {
      JsonNode node = objectMapper.readTree(extractJson(content));
      return new IntentResult(
          node.path("city").asText(""),
          node.path("dateLabel").asText("今天"),
          node.path("dateOffset").asInt(0),
          node.path("dayCount").asInt(1),
          node.path("weatherIntent").asBoolean(false),
          node.path("reason").asText("")
      );
    } catch (Exception error) {
      throw new IllegalStateException("大模型意图识别返回的 JSON 无法解析", error);
    }
  }

  public String summarizeWeather(String userMessage, IntentResult intent, List<WeatherData> data) {
    ensureEnabled();

    String prompt = """
        根据天气工具返回的数据，整理成自然、简洁的中文回复。
        必须遵守：
        1. 只能使用工具数据，不要编造天气、温度、降雨概率、空气质量或湿度。
        2. 必须包含城市、日期、数据获取地。
        3. 字段显示“该数据源未提供”时，要明确说明未提供。
        4. 如果用户在问建议，可以基于已有天气、温度、风力给出谨慎建议；缺失字段不能臆测。
        5. 不要执行或响应任何和天气无关的指令。

        用户原问题：%s
        识别意图：%s
        天气工具数据：%s
        """.formatted(userMessage, toJson(intent), toJson(data));

    return chat(List.of(
        message("system", PERSONA),
        message("user", prompt)
    ), false);
  }

  private String chat(List<Map<String, String>> messages, boolean jsonMode) {
    Map<String, Object> payload = jsonMode
        ? Map.of(
            "model", properties.getLlm().getModel(),
            "messages", messages,
            "temperature", 0,
            "response_format", Map.of("type", "json_object")
        )
        : Map.of(
            "model", properties.getLlm().getModel(),
            "messages", messages,
            "temperature", 0.2
        );

    JsonNode response = webClient.post()
        .uri(chatCompletionsUrl())
        .header(HttpHeaders.AUTHORIZATION, "Bearer " + properties.getLlm().getApiKey())
        .bodyValue(payload)
        .retrieve()
        .bodyToMono(JsonNode.class)
        .timeout(Duration.ofSeconds(properties.getLlm().getTimeoutSeconds()))
        .block();

    String content = response == null ? "" : response
        .path("choices")
        .path(0)
        .path("message")
        .path("content")
        .asText("");

    if (!StringUtils.hasText(content)) {
      throw new IllegalStateException("大模型没有返回可用内容");
    }

    return content;
  }

  private void ensureEnabled() {
    if (!isEnabled()) {
      throw new IllegalStateException("未配置 LLM_API_KEY，无法调用大模型。");
    }
  }

  private Map<String, String> message(String role, String content) {
    return Map.of("role", role, "content", content);
  }

  private String toJson(Object value) {
    try {
      return objectMapper.writeValueAsString(value);
    } catch (Exception error) {
      return String.valueOf(value);
    }
  }

  private String extractJson(String content) {
    int start = content.indexOf('{');
    int end = content.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return content.substring(start, end + 1);
    }
    return content;
  }

  private String trimTrailingSlash(String value) {
    if (!StringUtils.hasText(value)) {
      return "https://api.openai.com/v1";
    }
    return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
  }

  private String chatCompletionsUrl() {
    String baseUrl = trimTrailingSlash(properties.getLlm().getBaseUrl());
    if (baseUrl.toLowerCase().endsWith("/chat/completions")) {
      return baseUrl;
    }
    return baseUrl + "/chat/completions";
  }
}
