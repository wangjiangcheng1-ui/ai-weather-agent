package com.example.weatheragent.model;

public record WeatherData(
    String city,
    String date,
    String weather,
    String temperature,
    String wind,
    String airQuality,
    String humidity,
    String dataSource,
    String sourceUrl,
    String fetchedAt
) {
}
