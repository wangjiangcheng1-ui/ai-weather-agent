package com.example.weatheragent.model;

public record IntentResult(
    String city,
    String dateLabel,
    int dateOffset,
    int dayCount,
    boolean weatherIntent,
    String reason
) {
  public IntentResult {
    dayCount = Math.max(1, dayCount);
  }

  public IntentResult(String city, String dateLabel, int dateOffset, boolean weatherIntent, String reason) {
    this(city, dateLabel, dateOffset, 1, weatherIntent, reason);
  }

  public static IntentResult empty(String reason) {
    return new IntentResult("", "today", 0, 1, false, reason);
  }
}
