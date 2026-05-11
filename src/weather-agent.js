const { scrapeWeather } = require("./weather-scraper");

const INTENT_WORDS = [
  "天气",
  "查询",
  "查一下",
  "帮我",
  "看看",
  "今天",
  "明天",
  "后天",
  "现在",
  "气温",
  "温度",
  "怎么样",
  "如何",
  "的"
];

function detectDate(message) {
  const now = new Date();
  const target = new Date(now);

  if (/后天/.test(message)) {
    target.setDate(target.getDate() + 2);
    return { label: "后天", date: formatDate(target) };
  }

  if (/明天/.test(message)) {
    target.setDate(target.getDate() + 1);
    return { label: "明天", date: formatDate(target) };
  }

  return { label: "今天", date: formatDate(target) };
}

function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function extractCity(message) {
  const cleaned = String(message || "")
    .replace(/[，。！？,.!?]/g, " ")
    .replace(/\s+/g, "")
    .trim();

  if (!cleaned) return "";

  let city = cleaned;
  for (const word of INTENT_WORDS) {
    city = city.replaceAll(word, "");
  }

  city = city.replace(/^(我要|我想|请|请你|能不能|可以|麻烦|给我)/, "");
  city = city.replace(/(市|区|县)$/g, "");

  return city.slice(0, 30);
}

function formatWeatherReply(weather) {
  const lines = [
    `城市：${weather.city}`,
    `日期：${weather.date}`,
    `数据获取地：${weather.dataSource}`,
    `天气：${weather.weather || "暂无"}`,
    `温度：${weather.temperature || "暂无"}`,
    `风力：${weather.wind || "暂无"}`,
    `空气质量：${weather.airQuality || "暂无"}`
  ];

  if (weather.humidity) lines.push(`湿度：${weather.humidity}`);
  if (weather.sourceUrl) lines.push(`来源链接：${weather.sourceUrl}`);

  return lines.join("\n");
}

async function runWeatherAgent(message) {
  const city = extractCity(message);
  const targetDate = detectDate(message);

  if (!city) {
    return {
      ok: false,
      type: "clarify",
      message: "请告诉我要查询的城市，例如：北京天气、查询上海明天天气。"
    };
  }

  const weather = await scrapeWeather({ city, targetDate });

  return {
    ok: true,
    type: "weather",
    query: {
      message,
      city,
      date: targetDate.date,
      dateLabel: targetDate.label
    },
    data: weather,
    message: formatWeatherReply(weather)
  };
}

module.exports = {
  runWeatherAgent,
  extractCity,
  detectDate,
  formatWeatherReply
};
