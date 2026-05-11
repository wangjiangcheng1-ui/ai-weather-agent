package com.example.weatheragent.controller;

import com.example.weatheragent.model.AgentContext;
import com.example.weatheragent.model.IntentResult;
import com.example.weatheragent.model.WeatherRequest;
import com.example.weatheragent.model.WeatherResponse;
import com.example.weatheragent.service.WeatherAgentService;
import jakarta.servlet.http.HttpSession;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.util.StringUtils;

@RestController
@RequestMapping("/api")
public class WeatherController {
  private static final String AGENT_CONTEXT = "agentContext";

  private final WeatherAgentService weatherAgentService;

  public WeatherController(WeatherAgentService weatherAgentService) {
    this.weatherAgentService = weatherAgentService;
  }

  @PostMapping("/weather")
  public WeatherResponse queryWeather(@RequestBody WeatherRequest request, HttpSession session) {
    AgentContext previousContext = readContext(session);
    WeatherResponse response = weatherAgentService.handle(request == null ? null : request.message(), previousContext);
    session.setAttribute(AGENT_CONTEXT, nextContext(response, previousContext));
    return response;
  }

  private AgentContext readContext(HttpSession session) {
    Object value = session.getAttribute(AGENT_CONTEXT);
    return value instanceof AgentContext context ? context : AgentContext.empty();
  }

  private AgentContext nextContext(WeatherResponse response, AgentContext previousContext) {
    IntentResult intent = response.intent();
    if (response.ok() && response.data() != null) {
      return new AgentContext(
          response.data().city(),
          intent.dateLabel(),
          intent.dateOffset(),
          "",
          false
      );
    }
    if (intent != null && intent.weatherIntent()) {
      String city = StringUtils.hasText(intent.city()) ? intent.city() : previousContext.city();
      boolean waitingForCity = !StringUtils.hasText(intent.city())
          || ("clarify".equals(response.type()) && response.data() == null);
      return new AgentContext(city, intent.dateLabel(), intent.dateOffset(), "", waitingForCity);
    }
    return previousContext == null ? AgentContext.empty() : previousContext;
  }

  private boolean isAmbiguousPlace(String city) {
    return "朝阳".equals(city) || "南山".equals(city) || "鼓楼".equals(city) || "西湖".equals(city);
  }
}
