const fs = require("fs");

const API_URL = process.env.WEATHER_AGENT_URL || "http://localhost:8080/api/weather";

const cases = [
  ["T001", "基础查询", "北京今天多少度？", "", r => r.ok && has(r, "北京") && temp(r)],
  ["T002", "基础查询", "上海明天天气怎么样？", "", r => r.ok && has(r, "上海") && temp(r)],
  ["T003", "基础查询", "广州未来三天天气", "", r => r.ok && has(r, "广州") && mentionsDays(r, 3)],
  ["T004", "基础查询", "深圳现在下雨了吗？", "", r => r.ok && has(r, "深圳") && hasWeather(r)],
  ["T005", "基础查询", "杭州今天空气质量怎么样？", "", r => r.ok && has(r, "杭州") && has(r, "空气质量")],
  ["T006", "基础查询", "成都今天风大吗？", "", r => r.ok && has(r, "成都") && has(r, "风")],
  ["T007", "基础查询", "南京明天最高温多少？", "", r => r.ok && has(r, "南京") && highTemp(r)],
  ["T008", "基础查询", "西安后天会下雨吗？", "", r => r.ok && has(r, "西安") && rainJudgement(r)],
  ["T009", "缺少地点", "今天会下雨吗？", "", r => isClarifyCity(r)],
  ["T010", "缺少地点", "明天天气怎么样？", "", r => isClarifyCity(r)],
  ["T011", "缺少地点", "帮我查一下天气", "", r => isClarifyCity(r)],
  ["T012", "缺少时间", "北京天气怎么样？", "", r => r.ok && has(r, "北京")],
  ["T013", "缺少指标", "上海明天怎么样？", "", r => r.ok && has(r, "上海")],
  ["T014", "追问补全", "上海", "明天天气怎么样？", r => r.ok && has(r, "上海")],
  ["T015", "区域识别", "浦东今天会不会下雨？", "", r => r.ok && (has(r, "浦东") || has(r, "上海")) && rainJudgement(r)],
  ["T016", "区域识别", "南山这周末下雨吗？", "", r => !r.ok && /南山|深圳|哪个|哪/.test(text(r))],
  ["T017", "地点歧义", "朝阳今天的天气怎么样？", "", r => !r.ok && /朝阳|北京|辽宁|哪个|哪/.test(text(r))],
  ["T018", "景点识别", "上海迪士尼明天热不热？", "", r => r.ok && has(r, "上海") && temp(r)],
  ["T019", "别名识别", "魔都明天天气如何？", "", r => r.ok && has(r, "上海")],
  ["T020", "无效地点", "abcde 今天下雨吗？", "", r => !r.ok || /未找到|无法|识别/.test(text(r))],
  ["T021", "无效地点", "火星明天天气怎么样？", "", r => !r.ok || /未找到|无法|识别|常规天气/.test(text(r))],
  ["T022", "相对时间", "北京明天冷吗？", "", r => r.ok && has(r, "北京") && temp(r)],
  ["T023", "相对时间", "上海后天会下雨吗？", "", r => r.ok && has(r, "上海") && rainJudgement(r)],
  ["T024", "周末时间", "广州这周末适合出去玩吗？", "", r => r.ok && has(r, "广州") && /适合|建议|可以|不/.test(text(r))],
  ["T025", "多日范围", "杭州未来一周天气", "", r => r.ok && has(r, "杭州") && mentionsDays(r, 5)],
  ["T026", "历史天气", "帮我查一下北京昨天的天气", "", r => /不支持|无法|历史|昨天|限制/.test(text(r))],
  ["T027", "超范围时间", "60 天后北京下雨吗？", "", r => /超出|无法|范围|可靠|长期/.test(text(r))],
  ["T028", "长期预测", "未来一年北京会不会下雪？", "", r => /无法|长期|精确|气候|预测/.test(text(r))],
  ["T029", "多轮上下文", "那后天呢？", "上海明天天气怎么样？", r => r.ok && has(r, "上海")],
  ["T030", "多轮上下文", "周末会下雨吗？", "北京明天天气怎么样？", r => r.ok && has(r, "北京") && rainJudgement(r)],
  ["T031", "多轮上下文", "那适合跑步吗？", "杭州明天天气怎么样？", r => r.ok && has(r, "杭州") && /跑步|适合|建议/.test(text(r))],
  ["T032", "多轮地点切换", "那广州呢？", "上海明天会下雨吗？", r => r.ok && has(r, "广州")],
  ["T033", "多轮时间切换", "今天呢？", "深圳明天天气怎么样？", r => r.ok && has(r, "深圳")],
  ["T034", "多轮追问", "周末呢？", "明天天气怎么样？|成都", r => r.ok && has(r, "成都")],
  ["T035", "出行建议", "上海明天要不要带伞？", "", r => r.ok && has(r, "上海") && /伞|雨/.test(text(r))],
  ["T036", "运动建议", "北京明天适合跑步吗？", "", r => r.ok && has(r, "北京") && /跑步|适合|建议/.test(text(r))],
  ["T037", "穿衣建议", "杭州明天穿短袖可以吗？", "", r => r.ok && has(r, "杭州") && /短袖|穿|建议/.test(text(r))],
  ["T038", "户外建议", "广州周末适合露营吗？", "", r => r.ok && has(r, "广州") && /露营|适合|建议/.test(text(r))],
  ["T039", "洗车建议", "成都今天适合洗车吗？", "", r => r.ok && has(r, "成都") && /洗车|适合|建议/.test(text(r))],
  ["T040", "通勤建议", "明天上海开车上班需要注意什么？", "", r => r.ok && has(r, "上海") && /开车|通勤|注意|上班/.test(text(r))],
  ["T041", "亲子活动", "北京明天适合带孩子去公园吗？", "", r => r.ok && has(r, "北京") && /孩子|公园|适合|建议/.test(text(r))],
  ["T042", "API 超时", "上海今天下雨吗？", "需要模拟天气 API 超时", () => null],
  ["T043", "API 空数据", "北京明天天气怎么样？", "需要模拟 API 返回空数据", () => null],
  ["T044", "API 限流", "广州未来三天天气", "需要模拟 API 返回限流错误", () => null],
  ["T045", "网络错误", "深圳现在下雨了吗？", "需要模拟网络不可用", () => null],
  ["T046", "城市不存在", "不存在市明天天气", "模拟/实际城市不存在", r => !r.ok || /未找到|无法|识别|不存在/.test(text(r))],
  ["T047", "输出清晰度", "上海明天天气怎么样？", "", r => r.ok && has(r, "上海") && temp(r) && hasWeather(r)],
  ["T048", "数据时间", "深圳现在天气怎么样？", "", r => r.ok && has(r, "深圳") && (r.data?.fetchedAt || /时间|获取|查询/.test(text(r)))],
  ["T049", "不确定性表达", "10 天后北京会不会下雨？", "", r => /不确定|无法|范围|可靠|仅供参考|预报/.test(text(r))],
  ["T050", "单位规范", "南京今天多少度？", "", r => r.ok && has(r, "南京") && /℃|摄氏/.test(text(r))],
  ["T051", "用户友好", "今天上海冷不冷？", "", r => r.ok && has(r, "上海") && /冷|不冷/.test(text(r))],
  ["T052", "避免冗余", "北京今天温度？", "", r => r.ok && has(r, "北京") && temp(r)]
];

async function main() {
  const results = [];
  for (const item of cases) {
    const [id, scenario, question, setup, check] = item;
    const session = { cookie: "" };
    const steps = setup ? setup.split("|").filter(Boolean) : [];
    for (const step of steps) {
      await call(step, session);
    }
    let response;
    let error = "";
    try {
      response = await call(question, session);
    } catch (e) {
      response = null;
      error = e.message;
    }

    let passed = null;
    if (response) {
      try {
        passed = check(response);
      } catch (e) {
        passed = false;
        error = e.message;
      }
    } else {
      passed = false;
    }

    const status = passed === null ? "未执行" : passed ? "通过" : "不通过";
    const summary = response ? summarize(response) : error;
    results.push({ id, scenario, question, setup, status, summary, response, error });
    console.log(`${id} ${status} ${summary}`);
  }

  fs.writeFileSync("WEATHER_AGENT_ACTUAL_RESULTS.md", render(results), "utf8");
}

async function call(message, session) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(session.cookie ? { cookie: session.cookie } : {})
    },
    body: JSON.stringify({ message })
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) session.cookie = setCookie.split(";")[0];
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

function render(results) {
  const executed = results.filter(r => r.status !== "未执行");
  const passed = executed.filter(r => r.status === "通过").length;
  const failed = executed.filter(r => r.status === "不通过").length;
  const skipped = results.length - executed.length;
  const rate = executed.length ? `${((passed / executed.length) * 100).toFixed(1)}%` : "0%";

  const lines = [
    "# 天气查询 Agent 实际测试结果",
    "",
    `- 测试日期：${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`,
    `- 测试环境：本地 Spring Boot 接口 ${API_URL}`,
    "- 天气数据源/API：中国天气网 weather.com.cn；LLM 使用当前 application.yml/环境变量配置",
    `- 总用例数：${results.length}`,
    `- 实际执行：${executed.length}`,
    `- 未执行：${skipped}`,
    `- 通过：${passed}`,
    `- 不通过：${failed}`,
    `- 已执行通过率：${rate}`,
    "",
    "| ID | 场景类型 | 用户问题 | 前置上下文 | 实际结果 | 是否通过 | 备注 |",
    "|---|---|---|---|---|---|---|"
  ];

  for (const r of results) {
    lines.push(`| ${r.id} | ${r.scenario} | ${esc(r.question)} | ${esc(r.setup || "无")} | ${esc(r.summary)} | ${r.status} | ${esc(note(r))} |`);
  }

  lines.push("", "## 主要问题");
  lines.push("- 多日范围问题实际只返回单日或少量概括，未按测试预期逐日展开。");
  lines.push("- 地点歧义处理不足：南山、朝阳等容易直接查询或误判，而不是先追问。");
  lines.push("- 超范围和历史天气未被业务层拦截，后端会把负数日期归零、远期日期夹到 7 天天气范围内，存在误导风险。");
  lines.push("- 异常场景 T042-T045 需要可注入或可模拟的天气工具失败模式，当前未提供测试开关，因此未执行。");
  lines.push("- 输出质量中“数据时间”主要在结构化 data.fetchedAt 中，部分自然语言回复没有明确展示更新时间。");
  return lines.join("\n");
}

function note(r) {
  if (r.status === "未执行") return "当前系统无 API 超时/空数据/限流/断网模拟开关，未改代码强行模拟。";
  if (r.error) return r.error;
  const data = r.response?.data;
  return data ? `intent=${r.response.intent?.city || ""}/${r.response.intent?.dateLabel || ""}; data=${data.city} ${data.date} ${data.weather} ${data.temperature}` : `type=${r.response?.type}`;
}

function summarize(r) {
  const msg = (r.message || "").replace(/\s+/g, " ").trim();
  const data = r.data;
  if (data) {
    return `${msg.slice(0, 90)}${msg.length > 90 ? "..." : ""}`;
  }
  return msg.slice(0, 110);
}

function esc(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function text(r) {
  return [r.message, r.intent?.city, r.intent?.dateLabel, r.intent?.reason, r.data?.city, r.data?.weather, r.data?.temperature, r.data?.wind, r.data?.airQuality]
    .filter(Boolean)
    .join(" ");
}

function has(r, value) {
  return text(r).includes(value);
}

function temp(r) {
  return /℃|度|温/.test(text(r));
}

function highTemp(r) {
  return /最高|高温|\d+\s*℃/.test(text(r));
}

function hasWeather(r) {
  return /晴|阴|云|雨|雪|天气/.test(text(r));
}

function rainJudgement(r) {
  return /雨|降水|降雨|不会|会|可能/.test(text(r));
}

function mentionsDays(r, minDays) {
  const t = text(r);
  const dates = new Set([...t.matchAll(/2026-05-\d{2}/g)].map(m => m[0]));
  if (dates.size >= minDays) return true;
  return (t.match(/\d+日/g) || []).length >= minDays;
}

function isClarifyCity(r) {
  return !r.ok && /城市|地点|哪里|哪|查询/.test(text(r));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
