const form = document.querySelector("#composer");
const input = document.querySelector("#messageInput");
const messages = document.querySelector("#messages");
const statusEl = document.querySelector("#status");

form.addEventListener("submit", async event => {
  event.preventDefault();

  const message = input.value.trim();
  if (!message) return;

  appendMessage("user", message);
  input.value = "";
  setLoading(true);

  try {
    const response = await fetch("/api/weather", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ message })
    });

    const result = await response.json();
    appendMessage("assistant", result.message || "查询失败，请稍后重试。");

    if (Array.isArray(result.forecasts) && result.forecasts.length) {
      for (const forecast of result.forecasts) {
        appendWeatherCard(forecast, result.llmEnabled);
      }
    } else if (result.data) {
      appendWeatherCard(result.data, result.llmEnabled);
    }
  } catch (error) {
    appendMessage("assistant", `查询失败：${error.message}`);
  } finally {
    setLoading(false);
  }
});

function appendMessage(role, text) {
  const item = document.createElement("article");
  item.className = `message ${role}`;

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;

  item.appendChild(bubble);
  messages.appendChild(item);
  scrollToBottom();
}

function appendWeatherCard(data, llmEnabled) {
  const item = document.createElement("article");
  item.className = "message assistant";

  const card = document.createElement("div");
  card.className = "weather-card";

  const title = document.createElement("div");
  title.className = "weather-title";
  title.textContent = `${data.city}天气数据`;
  card.appendChild(title);

  const rows = [
    ["城市", data.city],
    ["日期", data.date],
    ["天气", data.weather || "暂无"],
    ["温度", data.temperature || "暂无"],
    ["风力", data.wind || "暂无"],
    ["空气质量", data.airQuality || "暂无"],
    ["湿度", data.humidity || "暂无"],
    ["数据获取地", data.dataSource || "暂无"],
    ["LLM", llmEnabled ? "已启用" : "未配置"]
  ];

  for (const [label, value] of rows) {
    const row = document.createElement("div");
    row.className = "weather-row";

    const labelNode = document.createElement("span");
    labelNode.textContent = label;

    const valueNode = document.createElement("strong");
    valueNode.textContent = value;

    row.append(labelNode, valueNode);
    card.appendChild(row);
  }

  if (data.sourceUrl) {
    const link = document.createElement("a");
    link.className = "source-link";
    link.href = data.sourceUrl;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "打开来源页面";
    card.appendChild(link);
  }

  item.appendChild(card);
  messages.appendChild(item);
  scrollToBottom();
}

function setLoading(isLoading) {
  statusEl.textContent = isLoading ? "Searching" : "Ready";
  form.classList.toggle("is-loading", isLoading);
  input.disabled = isLoading;
  form.querySelector("button").disabled = isLoading;
}

function scrollToBottom() {
  messages.scrollTop = messages.scrollHeight;
}
