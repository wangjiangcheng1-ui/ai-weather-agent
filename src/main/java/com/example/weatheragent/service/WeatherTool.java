package com.example.weatheragent.service;

import com.example.weatheragent.model.WeatherData;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Service;

@Service
public class WeatherTool {
  private static final long CACHE_TTL_MS = 5 * 60 * 1000;

  private final ObjectMapper objectMapper;
  private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

  public WeatherTool(ObjectMapper objectMapper) {
    this.objectMapper = objectMapper;
  }

  public WeatherData query(String city, int dateOffset) {
    List<WeatherData> forecasts = queryRange(city, dateOffset, 1);
    if (forecasts.isEmpty()) {
      throw new IllegalStateException("Weather tool returned no usable data.");
    }
    return forecasts.get(0);
  }

  public List<WeatherData> queryRange(String city, int dateOffset, int dayCount) {
    if (dateOffset < 0 || dateOffset > WeatherAgentService.MAX_FORECAST_OFFSET) {
      throw new IllegalArgumentException("Weather tool only supports today through the next 7 days.");
    }

    int safeDayCount = Math.max(1, Math.min(dayCount, WeatherAgentService.MAX_FORECAST_OFFSET - dateOffset + 1));
    LocalDate targetDate = LocalDate.now(ZoneId.of("Asia/Shanghai")).plusDays(dateOffset);
    String cacheKey = city + ":" + targetDate + ":" + safeDayCount;
    CacheEntry cached = cache.get(cacheKey);
    if (cached != null && System.currentTimeMillis() - cached.createdAt < CACHE_TTL_MS) {
      return cached.data;
    }

    List<WeatherData> data = runNodeWeatherTool(city, targetDate, safeDayCount);
    cache.put(cacheKey, new CacheEntry(System.currentTimeMillis(), data));
    return data;
  }

  private List<WeatherData> runNodeWeatherTool(String city, LocalDate targetDate, int dayCount) {
    try {
      ProcessBuilder builder = new ProcessBuilder(
          "node",
          "scripts/weather-tool.js",
          city,
          targetDate.toString(),
          String.valueOf(dayCount)
      );
      builder.redirectErrorStream(true);

      Process process = builder.start();
      StringBuilder output = new StringBuilder();
      try (BufferedReader reader = new BufferedReader(
          new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
        String line;
        while ((line = reader.readLine()) != null) {
          output.append(line).append(System.lineSeparator());
        }
      }

      boolean finished = process.waitFor(Duration.ofSeconds(60).toMillis(), TimeUnit.MILLISECONDS);
      if (!finished) {
        process.destroyForcibly();
        throw new IllegalStateException("Weather tool timed out.");
      }
      if (process.exitValue() != 0) {
        List<String> candidates = extractAmbiguousCandidates(output.toString());
        if (!candidates.isEmpty()) {
          throw new AmbiguousPlaceException(candidates);
        }
        throw new IllegalStateException(output.toString().trim());
      }

      return objectMapper.readerForListOf(WeatherData.class).readValue(output.toString());
    } catch (AmbiguousPlaceException error) {
      throw error;
    } catch (Exception error) {
      throw new IllegalStateException("Weather tool query failed: " + error.getMessage(), error);
    }
  }

  private List<String> extractAmbiguousCandidates(String output) {
    String marker = "AMBIGUOUS_PLACE:";
    int start = output.indexOf(marker);
    if (start < 0) {
      return List.of();
    }
    String json = output.substring(start + marker.length()).trim();
    int arrayStart = json.indexOf('[');
    int arrayEnd = json.lastIndexOf(']');
    if (arrayStart < 0 || arrayEnd < arrayStart) {
      return List.of();
    }
    try {
      JsonNode root = objectMapper.readTree(json.substring(arrayStart, arrayEnd + 1));
      java.util.ArrayList<String> candidates = new java.util.ArrayList<>();
      for (JsonNode item : root) {
        String name = item.path("name").asText("");
        if (!name.isBlank()) {
          candidates.add(name);
        }
      }
      return candidates;
    } catch (Exception ignored) {
      return List.of();
    }
  }

  public static class AmbiguousPlaceException extends RuntimeException {
    private final List<String> candidates;

    public AmbiguousPlaceException(List<String> candidates) {
      super("Ambiguous place: " + String.join(", ", candidates));
      this.candidates = List.copyOf(candidates);
    }

    public List<String> candidates() {
      return candidates;
    }
  }

  private record CacheEntry(long createdAt, List<WeatherData> data) {
  }
}
