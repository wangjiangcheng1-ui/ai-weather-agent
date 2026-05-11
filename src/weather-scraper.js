const path = require("path");
const { execFile } = require("child_process");

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

async function scrapeWeather({ city, targetDate }) {
  const cacheKey = `${city}:${targetDate.date}`;
  const cached = cache.get(cacheKey);

  if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const data = await runWeatherComTool(city, targetDate.date);
  cache.set(cacheKey, { createdAt: Date.now(), data });
  return data;
}

function runWeatherComTool(city, date) {
  const scriptPath = path.join(__dirname, "..", "scripts", "weather-tool.js");

  return new Promise((resolve, reject) => {
    execFile("node", [scriptPath, city, date], { timeout: 70000 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || error.message).trim()));
        return;
      }

      try {
        resolve(JSON.parse(stdout));
      } catch (parseError) {
        reject(new Error(`中国天气网返回数据解析失败：${parseError.message}`));
      }
    });
  });
}

module.exports = {
  scrapeWeather
};
