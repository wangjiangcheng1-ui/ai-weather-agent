package com.example.weatheragent.service;

import com.example.weatheragent.model.AgentContext;
import com.example.weatheragent.model.IntentResult;
import com.example.weatheragent.model.WeatherData;
import com.example.weatheragent.model.WeatherResponse;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

@Service
public class WeatherAgentService {
  public static final int MAX_MESSAGE_LENGTH = 300;
  public static final int MAX_FORECAST_OFFSET = 6;

  private static final Logger log = LoggerFactory.getLogger(WeatherAgentService.class);
  private static final Pattern WEATHER_KEYWORDS = Pattern.compile(
      "天气|气温|温度|几度|冷|热|下雨|降雨|雨|雪|风|空气|湿度|预报|适合|伞|穿|跑步|露营|洗车|通勤|公园"
  );
  private static final Pattern FOLLOW_UP_WORDS = Pattern.compile(
      "那|呢|这个|这里|今天|明天|后天|周末|还会|会吗|适合吗|可以吗"
  );
  private static final Pattern CITY_ONLY = Pattern.compile("^[\\p{IsHan}A-Za-z·\\s]{1,20}$");
  private static final Set<String> INVALID_CITY_WORDS = Set.of(
      "火星", "月球", "太阳", "宇宙", "不存在市", "abcde", "天气", "今天", "明天", "后天"
  );
  private static final Map<String, String> KNOWN_PLACE_TO_CITY = Map.ofEntries(
      Map.entry("浦东", "上海"),
      Map.entry("浦东新区", "上海"),
      Map.entry("上海浦东", "上海"),
      Map.entry("上海浦东新区", "上海"),
      Map.entry("迪士尼", "上海"),
      Map.entry("上海迪士尼", "上海"),
      Map.entry("上海迪士尼乐园", "上海"),
      Map.entry("魔都", "上海")
  );
  private static final List<AmbiguousPlace> AMBIGUOUS_PLACES = List.of(
      new AmbiguousPlace("朝阳", "你说的“朝阳”是北京朝阳、辽宁朝阳，还是其他地方？请补充城市或省份。"),
      new AmbiguousPlace("南山", "“南山”可能指深圳南山、重庆南山等地点，请告诉我具体城市。"),
      new AmbiguousPlace("浦东", "你是想查上海浦东的天气吗？如果是，请直接说“上海浦东”或“上海”。")
  );

  private final LlmClient llmClient;
  private final WeatherTool weatherTool;

  public WeatherAgentService(LlmClient llmClient, WeatherTool weatherTool) {
    this.llmClient = llmClient;
    this.weatherTool = weatherTool;
  }

  public WeatherResponse handle(String rawMessage, AgentContext previousContext) {
    AgentContext context = previousContext == null ? AgentContext.empty() : previousContext;
    String message = normalizeMessage(rawMessage);
    if (!StringUtils.hasText(message)) {
      return WeatherResponse.clarify("请告诉我你要查哪个城市、哪一天的天气。", IntentResult.empty("empty message"), llmClient.isEnabled());
    }
    if (message.length() > MAX_MESSAGE_LENGTH) {
      return WeatherResponse.clarify("问题太长了，请把天气查询控制在 300 个字以内。", IntentResult.empty("message too long"), llmClient.isEnabled());
    }
    if (!isWeatherRelated(message, context)) {
      return WeatherResponse.clarify("我是天气查询助手，只能回答天气、气温、降雨、风力和天气相关出行建议。", IntentResult.empty("not weather related"), llmClient.isEnabled());
    }
    if (!llmClient.isEnabled()) {
      return WeatherResponse.clarify(
          "未配置大模型 API Key，无法识别天气查询意图。请先配置 LLM_API_KEY。",
          IntentResult.empty("LLM is not configured"),
          false
      );
    }

    IntentResult intent;
    try {
      intent = llmClient.extractIntent(message, context);
    } catch (Exception error) {
      log.warn("LLM intent extraction failed", error);
      return WeatherResponse.clarify("暂时无法理解这个天气问题，请换一种说法，比如“北京明天天气怎么样”。", IntentResult.empty("LLM intent extraction failed"), true);
    }

    intent = applyContext(message, intent, context);

    if (!intent.weatherIntent()) {
      return WeatherResponse.clarify("我是天气查询助手，请问你想查哪个城市、哪一天的天气？", intent, true);
    }

    WeatherResponse blocked = validateIntent(intent);
    if (blocked != null) {
      return blocked;
    }

    try {
      List<WeatherData> forecasts = weatherTool.queryRange(intent.city(), intent.dateOffset(), intent.dayCount());
      String reply = llmClient.summarizeWeather(message, intent, forecasts);
      return WeatherResponse.weather(reply, intent, forecasts, true);
    } catch (WeatherTool.AmbiguousPlaceException ambiguous) {
      return WeatherResponse.clarify(buildAmbiguousPlaceMessage(intent.city(), ambiguous.candidates()), intent, true);
    } catch (Exception error) {
      log.warn("Weather query failed for city={}, dateOffset={}", intent.city(), intent.dateOffset(), error);
      return WeatherResponse.clarify("暂时无法获取这个地点的天气数据，请确认城市名称后稍后再试。", intent, true);
    }
  }

  private IntentResult applyContext(String message, IntentResult intent, AgentContext context) {
    String city = normalizeKnownPlace(cleanCity(intent.city()));
    String explicitDistrict = extractExplicitDistrict(message);
    if (StringUtils.hasText(explicitDistrict)) {
      city = explicitDistrict;
    }
    int dateOffset = intent.dateOffset();
    int dayCount = inferDayCount(message, intent.dayCount());
    String dateLabel = StringUtils.hasText(intent.dateLabel()) ? intent.dateLabel() : "今天";
    String reason = intent.reason();

    if (!StringUtils.hasText(city) && StringUtils.hasText(context.city()) && looksLikeFollowUp(message)) {
      city = normalizeKnownPlace(context.city());
      reason = appendReason(reason, "沿用上一轮城市");
    }
    boolean confirmedContext = isConfirmation(message) && StringUtils.hasText(context.city());
    if (confirmedContext) {
      city = normalizeKnownPlace(context.city());
      reason = appendReason(reason, "confirmed previous place");
    }
    if ((context.waitingForCity() || isCityOnly(message)) && StringUtils.hasText(city) && !containsExplicitDate(message)) {
      dateOffset = context.dateOffset();
      dateLabel = context.dateLabel();
      reason = appendReason(reason, "沿用上一轮时间");
    }

    return new IntentResult(city, dateLabel, dateOffset, dayCount, intent.weatherIntent() || confirmedContext, reason);
  }

  private WeatherResponse validateIntent(IntentResult intent) {
    if (!StringUtils.hasText(intent.city())) {
      return WeatherResponse.clarify("请告诉我你要查询的城市，例如：北京今天气温、上海明天天气。", intent, true);
    }
    for (String invalid : INVALID_CITY_WORDS) {
      if (invalid.equalsIgnoreCase(intent.city())) {
        return WeatherResponse.clarify("我无法查询这个地点的常规天气数据，请提供真实城市或地区名称。", intent, true);
      }
    }
    for (AmbiguousPlace place : ambiguousPlaces()) {
      if (place.matches(intent.city())) {
        return WeatherResponse.clarify(place.message(), intent, true);
      }
    }
    if (intent.dateOffset() < 0) {
      return WeatherResponse.clarify("当前只支持查询今天到未来 7 天的天气，暂不支持历史天气。", intent, true);
    }
    if (intent.dateOffset() > MAX_FORECAST_OFFSET) {
      return WeatherResponse.clarify("当前只支持查询今天到未来 7 天的天气，超过 7 天的预报不够可靠，暂不提供确定天气结论。", intent, true);
    }
    if (intent.dateOffset() + intent.dayCount() - 1 > MAX_FORECAST_OFFSET) {
      return WeatherResponse.clarify("Forecast range is limited to today through the next 7 days.", intent, true);
    }
    return null;
  }

  private int inferDayCount(String message, int extractedDayCount) {
    int dayCount = Math.max(1, extractedDayCount);
    if (Pattern.compile("未来\\s*[一1]\\s*(周|星期)|一周|7\\s*天|七天").matcher(message).find()) {
      dayCount = Math.max(dayCount, 7);
    } else if (Pattern.compile("未来\\s*[三3]\\s*天|三天|3\\s*天").matcher(message).find()) {
      dayCount = Math.max(dayCount, 3);
    } else if (Pattern.compile("未来\\s*[两二2]\\s*天|两天|二天|2\\s*天").matcher(message).find()) {
      dayCount = Math.max(dayCount, 2);
    } else if (Pattern.compile("周末|星期六|星期日|星期天").matcher(message).find()) {
      dayCount = Math.max(dayCount, 2);
    }
    return Math.min(dayCount, MAX_FORECAST_OFFSET + 1);
  }

  private boolean isWeatherRelated(String message, AgentContext context) {
    return hasWeatherKeyword(message)
        || (StringUtils.hasText(context.city()) && looksLikeFollowUp(message))
        || (context.waitingForCity() && isCityOnly(message));
  }

  private boolean looksLikeFollowUp(String message) {
    return FOLLOW_UP_WORDS.matcher(message).find()
        || Pattern.compile("那|呢|这个|这里|今天|明天|后天|周末|还会|会吗|适合吗|可以吗").matcher(message).find()
        || isConfirmation(message)
        || isCityOnly(message);
  }

  private boolean isCityOnly(String message) {
    return CITY_ONLY.matcher(message).matches() && !hasWeatherKeyword(message);
  }

  private boolean hasWeatherKeyword(String message) {
    return WEATHER_KEYWORDS.matcher(message).find()
        || Pattern.compile("天气|气温|温度|几度|冷|热|下雨|降雨|雨|雪|风|空气|湿度|预报|适合|伞|穿|跑步|露营|洗车|通勤|公园").matcher(message).find();
  }

  private List<AmbiguousPlace> ambiguousPlaces() {
    return List.of(
        new AmbiguousPlace("朝阳", "“朝阳”可能指北京朝阳区、辽宁朝阳市等地方。请告诉我具体是哪个，例如：北京朝阳 或 辽宁朝阳。")
    );
  }

  private String buildAmbiguousPlaceMessage(String city, List<String> candidates) {
    return "“" + city + "”可能对应多个地点，请回复你要查询的具体地点："
        + String.join("、", candidates);
  }

  private boolean isConfirmation(String message) {
    return Pattern.compile("^(是|对|嗯|是的|对的|没错|可以|好|好的|yes|y)$", Pattern.CASE_INSENSITIVE)
        .matcher(message.trim())
        .find();
  }

  private String normalizeKnownPlace(String city) {
    String cleaned = cleanCity(city);
    if (!StringUtils.hasText(cleaned)) {
      return "";
    }
    return KNOWN_PLACE_TO_CITY.getOrDefault(cleaned, cleaned);
  }

  private String extractExplicitDistrict(String message) {
    java.util.regex.Matcher matcher = Pattern
        .compile("([\\p{IsHan}]{2,12}(?:新区|自治县|自治州|地区|林区|矿区|市辖区|区|县))")
        .matcher(message);
    return matcher.find() ? matcher.group(1) : "";
  }

  private boolean containsExplicitDate(String message) {
    return Pattern.compile("今天|明天|后天|周末|星期|周[一二三四五六日天末]|\\d+\\s*天后|昨天|前天|未来").matcher(message).find();
  }

  private String cleanCity(String city) {
    if (!StringUtils.hasText(city)) {
      return "";
    }
    return city.trim().replaceAll("[，。！？?!.、\\s]+$", "");
  }

  private String normalizeMessage(String rawMessage) {
    if (rawMessage == null) {
      return "";
    }
    return rawMessage.trim().replaceAll("\\s+", " ");
  }

  private String appendReason(String reason, String addition) {
    return StringUtils.hasText(reason) ? reason + "; " + addition : addition;
  }

  private record AmbiguousPlace(String keyword, String message) {
    boolean matches(String city) {
      return keyword.equals(city);
    }
  }
}
