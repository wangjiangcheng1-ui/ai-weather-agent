package com.example.weatheragent.model;

public record AgentContext(
    String city,
    String dateLabel,
    int dateOffset,
    String metric,
    boolean waitingForCity
) {
  public static AgentContext empty() {
    return new AgentContext("", "今天", 0, "", false);
  }
}
