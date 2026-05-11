package com.example.weatheragent.model;

import java.util.List;

public record WeatherResponse(
    boolean ok,
    String type,
    String message,
    IntentResult intent,
    WeatherData data,
    List<WeatherData> forecasts,
    boolean llmEnabled
) {
  public static WeatherResponse clarify(String message, IntentResult intent, boolean llmEnabled) {
    return new WeatherResponse(false, "clarify", message, intent, null, List.of(), llmEnabled);
  }

  public static WeatherResponse weather(String message, IntentResult intent, WeatherData data, boolean llmEnabled) {
    return weather(message, intent, data == null ? List.of() : List.of(data), llmEnabled);
  }

  public static WeatherResponse weather(String message, IntentResult intent, List<WeatherData> forecasts, boolean llmEnabled) {
    List<WeatherData> safeForecasts = forecasts == null ? List.of() : forecasts;
    WeatherData first = safeForecasts.isEmpty() ? null : safeForecasts.get(0);
    return new WeatherResponse(true, "weather", message, intent, first, safeForecasts, llmEnabled);
  }
}
