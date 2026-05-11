const { chromium } = require("playwright");

const WEATHER_HOME = "https://www.weather.com.cn";
const parentCityNameCache = new Map();

async function main() {
  const city = process.argv[2];
  const targetDate = process.argv[3];
  const dayCount = Math.max(1, Number(process.argv[4] || 1));

  if (!city || !targetDate) {
    throw new Error("Usage: node scripts/weather-tool.js <city> <yyyy-mm-dd> [day-count]");
  }

  const browser = await launchBrowser();

  try {
    const page = await browser.newPage({
      locale: "zh-CN",
      extraHTTPHeaders: {
        Referer: `${WEATHER_HOME}/`
      },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    });

    const cityInfo = await resolveCity(page, city);
    const sourceUrl = `${WEATHER_HOME}/weather/${cityInfo.code}.shtml`;

    await page.goto(sourceUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30000
    });

    const forecasts = await readForecasts(page);
    if (!forecasts.length) {
      throw new Error("中国天气网页面未解析到 7 天天气预报");
    }

    const startIndex = forecasts.findIndex(item => item.date === targetDate);
    const safeStartIndex = startIndex >= 0
      ? startIndex
      : Math.min(Math.max(daysBetween(forecasts[0].date, targetDate), 0), forecasts.length - 1);
    const selectedForecasts = forecasts.slice(safeStartIndex, safeStartIndex + dayCount);

    const result = selectedForecasts.map(forecast => ({
      city: cityInfo.name || city,
      date: forecast.date || targetDate,
      weather: forecast.weather,
      temperature: forecast.temperature,
      wind: forecast.wind,
      airQuality: "该数据源未提供",
      humidity: "该数据源未提供",
      dataSource: "中国天气网 weather.com.cn",
      sourceUrl,
      fetchedAt: new Date().toISOString()
    }));

    process.stdout.write(JSON.stringify(result));
  } finally {
    await browser.close();
  }
}

async function resolveCity(page, city) {
  const queries = [...new Set([city, stripDistrictSuffix(city), placeTail(city)].filter(Boolean))];
  let cityItem = null;

  for (const query of queries) {
    const items = await fetchSearchResults(query);
    const ambiguousCandidates = await findAmbiguousCandidates(items, city);
    if (ambiguousCandidates.length > 1) {
      throw new Error(`AMBIGUOUS_PLACE:${JSON.stringify(ambiguousCandidates)}`);
    }

    cityItem = await chooseBestCity(items, city) || await chooseBestCity(items, query);
    if (cityItem) break;
  }

  if (!cityItem) {
    throw new Error(`中国天气网未找到城市：${city}`);
  }

  return {
    code: cityItem.ref,
    name: city
  };
}

async function fetchSearchResults(query) {
  const searchUrl = `https://toy1.weather.com.cn/search?cityname=${encodeURIComponent(query)}`;
  const response = await fetch(searchUrl, {
    headers: {
      Referer: `${WEATHER_HOME}/`,
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    }
  });
  if (!response.ok) {
    throw new Error(`中国天气网城市搜索失败：HTTP ${response.status}`);
  }
  const buffer = await response.arrayBuffer();
  const text = new TextDecoder("utf-8").decode(buffer);
  return parseSearchResult(text);
}

function parseSearchResult(text) {
  const jsonText = text.trim().replace(/^[^(]*\(/, "").replace(/\)\s*$/, "");
  if (!jsonText) return [];

  const rawItems = JSON.parse(jsonText);
  return rawItems.map(item => {
    const ref = typeof item === "string" ? item : item.ref;
    const parts = String(ref || "").split("~");
    const names = parts
      .slice(1)
      .map(part => String(part || "").trim())
      .filter(Boolean)
      .filter(part => !/^[a-z-]+$/i.test(part) && !/^\d+$/.test(part));
    const uniqueNames = [...new Set(names)];
    const chineseNames = uniqueNames.filter(isChinesePlaceName);
    const primaryName = chineseNames[0] || parts[2] || parts[1] || "";

    return {
      ref: parts[0],
      name: primaryName,
      province: firstChinese(parts.slice(4)) || firstChinese(parts.slice(1).reverse()),
      parts,
      names: uniqueNames,
      displayName: formatCandidateLabel({ name: primaryName, names: uniqueNames, ref: parts[0] })
    };
  });
}

async function findAmbiguousCandidates(items, query) {
  const validItems = items.filter(item => item.ref && /^101\d{6}$/.test(item.ref));
  if (validItems.length < 2 || isQualifiedPlaceQuery(query)) return [];

  const normalizedQuery = normalizePlaceName(query);
  const scored = validItems
    .map((item, index) => ({
      item,
      index,
      score: scoreCityItem(item, normalizedQuery)
    }))
    .filter(entry => entry.score >= 95)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const seen = new Set();
  const candidates = [];
  for (const entry of scored) {
    const candidate = await buildCandidate(entry.item);
    const key = candidate.adminKey || candidate.code;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(candidate);
    if (candidates.length >= 5) break;
  }

  return candidates.length > 1
    ? candidates.map(({ adminKey, ...candidate }) => candidate)
    : [];
}

async function chooseBestCity(items, query) {
  const validItems = items.filter(item => item.ref && /^101\d{6}$/.test(item.ref));
  if (!validItems.length) return null;

  const normalizedQuery = normalizePlaceName(query);
  const scored = [];
  for (const [index, item] of validItems.entries()) {
    const parentCityName = await fetchParentCityName(item.ref);
    scored.push({
      item,
      index,
      score: scoreCityItem(item, normalizedQuery, parentCityName)
    });
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored[0].score > 0 ? scored[0].item : null;
}

function chooseBestCitySync(items, query) {
  const validItems = items.filter(item => item.ref && /^101\d{6}$/.test(item.ref));
  if (!validItems.length) return null;

  const normalizedQuery = normalizePlaceName(query);
  const scored = validItems.map((item, index) => ({
    item,
    index,
    score: scoreCityItem(item, normalizedQuery)
  }));

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored[0].score > 0 ? scored[0].item : null;
}

function scoreCityItem(item, normalizedQuery, parentCityName = "") {
  const names = [parentCityName, ...item.names].map(normalizePlaceName).filter(Boolean);
  const searchText = names.join("");
  let score = 0;

  if (names.some(name => name === normalizedQuery)) score = Math.max(score, 100);
  if (parentCityName && names.some(name => name !== normalizePlaceName(parentCityName) && normalizedQuery === normalizePlaceName(parentCityName) + name)) {
    score = Math.max(score, 110);
  }
  if (parentCityName && normalizedQuery.includes(normalizePlaceName(parentCityName)) && names.some(name => name !== normalizePlaceName(parentCityName) && normalizedQuery.includes(name))) {
    score = Math.max(score, 105);
  }
  if (names.some(name => stripDistrictSuffix(name) === normalizedQuery)) score = Math.max(score, 95);
  if (names.some(name => name === stripDistrictSuffix(normalizedQuery))) score = Math.max(score, 90);
  score = Math.max(score, scoreQualifiedQuery(searchText, normalizedQuery));
  if (searchText.includes(normalizedQuery)) score = Math.max(score, 88);
  if (names.some(name => name.includes(normalizedQuery) || normalizedQuery.includes(name))) score = Math.max(score, 70);
  if (item.ref && /^101\d{6}$/.test(item.ref) && score > 0) score += 5;

  return score;
}

function scoreQualifiedQuery(searchText, normalizedQuery) {
  if (normalizedQuery.length <= 2) return 0;
  const tail = placeTail(normalizedQuery);
  const prefix = normalizedQuery.slice(0, -tail.length);
  if (tail && prefix && searchText.includes(tail) && searchText.includes(prefix)) {
    return 98;
  }
  return 0;
}

async function buildCandidate(item) {
  const parentCityName = await fetchParentCityName(item.ref);
  const label = formatCandidateLabel(item, parentCityName);
  return {
    name: label,
    code: item.ref,
    adminKey: normalizePlaceName(label) || item.ref
  };
}

async function fetchParentCityName(code) {
  const parentCode = parentCityCode(code);
  if (!parentCode || parentCode === code) return "";
  if (parentCityNameCache.has(parentCode)) return parentCityNameCache.get(parentCode);

  try {
    const items = await fetchSearchResults(parentCode);
    const parent = items.find(item => item.ref === parentCode) || chooseBestCitySync(items, parentCode);
    const name = parent?.name || "";
    parentCityNameCache.set(parentCode, name);
    return name;
  } catch (error) {
    parentCityNameCache.set(parentCode, "");
    return "";
  }
}

function parentCityCode(code) {
  const normalized = String(code || "").trim();
  if (!/^101\d{6}$/.test(normalized) || normalized.endsWith("01") || normalized.endsWith("00")) {
    return "";
  }
  return `${normalized.slice(0, 7)}01`;
}

function formatCandidateLabel(item, parentCityName = "") {
  const names = [...new Set((item.names || []).filter(isChinesePlaceName))];
  const primary = firstChinese([item.name, ...names]) || item.ref || "";
  if (parentCityName && primary && normalizePlaceName(parentCityName) !== normalizePlaceName(primary)) {
    return `${parentCityName} ${primary}`;
  }

  const primaryKey = normalizePlaceName(primary);
  const admins = names
    .filter(name => normalizePlaceName(name) !== primaryKey && name !== "\u4E2D\u56FD")
    .reverse();
  return [...admins, primary].filter(Boolean).join(" ") || primary || item.ref || "";
}

function firstChinese(values) {
  return (values || []).find(isChinesePlaceName) || "";
}

function isChinesePlaceName(value) {
  const text = String(value || "").trim();
  return /[\u4E00-\u9FFF]/.test(text) && text !== "\u4E2D\u56FD";
}

function normalizePlaceName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[\uFF0C\u3002\uFF01\uFF1F,!\.\u3001]/g, "");
}

function stripDistrictSuffix(value) {
  return normalizePlaceName(value).replace(
    /(\u65B0\u533A|\u81EA\u6CBB\u53BF|\u81EA\u6CBB\u5DDE|\u5730\u533A|\u6797\u533A|\u77FF\u533A|\u5E02\u8F96\u533A|\u533A|\u53BF|\u5E02|\u5DDE|\u76DF)$/g,
    ""
  );
}

function isQualifiedPlaceQuery(query) {
  const normalized = normalizePlaceName(query);
  const bare = stripDistrictSuffix(normalized);
  return bare.length > 2 && bare === normalized;
}

function placeTail(value) {
  const normalized = stripDistrictSuffix(value);
  return normalized.length > 2 ? normalized.slice(-2) : "";
}

async function readForecasts(page) {
  const items = await page.$$eval("[id='7d'] li", elements =>
    elements.map(item => {
      const day = item.querySelector("h1")?.textContent?.trim() || "";
      const weather = item.querySelector(".wea")?.textContent?.trim() || "";
      const high = item.querySelector(".tem span")?.textContent?.trim() || "";
      const low = item.querySelector(".tem i")?.textContent?.trim() || "";
      const windDirection =
        item.querySelector(".win em span")?.getAttribute("title") ||
        item.querySelector(".win em")?.textContent?.trim() ||
        "";
      const windScale = item.querySelector(".win i")?.textContent?.trim() || "";

      return {
        day,
        weather,
        high,
        low,
        wind: [windDirection, windScale].filter(Boolean).join(" "),
        rawDay: day
      };
    }).filter(item => item.rawDay || item.weather || item.temperature)
  );

  return items.map(item => ({
    date: normalizeWeatherComDate(item.day),
    weather: item.weather,
    temperature: formatTemperature(item.high, item.low),
    wind: item.wind,
    rawDay: item.rawDay
  }));
}

function normalizeWeatherComDate(value) {
  const match = value.match(/(\d{1,2})日/);
  if (!match) return "";

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const day = Number(match[1]);
  let date = new Date(currentYear, currentMonth, day);

  if (date.getDate() !== day) return "";
  if (date.getTime() < startOfDay(now).getTime() - 3 * 24 * 60 * 60 * 1000) {
    date = new Date(currentYear, currentMonth + 1, day);
  }

  return formatDate(date);
}

function formatTemperature(high, low) {
  const cleanHigh = trimCelsius(high);
  const cleanLow = trimCelsius(low);
  if (cleanHigh && cleanLow) return `${cleanLow}℃ ~ ${cleanHigh}℃`;
  if (cleanLow) return `${cleanLow}℃`;
  if (cleanHigh) return `${cleanHigh}℃`;
  return "";
}

function trimCelsius(value) {
  return String(value || "").replace(/[℃\s]/g, "");
}

function daysBetween(startDate, endDate) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return 0;
  return Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
}

function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function startOfDay(value) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function formatDate(value) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function launchBrowser() {
  const edgePaths = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ];

  for (const executablePath of edgePaths) {
    try {
      return await chromium.launch({ executablePath, headless: true });
    } catch (error) {
      if (!/Executable doesn't exist/.test(error.message)) {
        throw error;
      }
    }
  }

  return chromium.launch({ headless: true });
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(error.stack || error.message);
    process.exit(1);
  });
}

module.exports = {
  parseSearchResult,
  findAmbiguousCandidates,
  chooseBestCity,
  scoreCityItem
};
