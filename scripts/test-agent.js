const { runWeatherAgent } = require("../src/weather-agent");

const query = process.argv.slice(2).join(" ") || "北京天气";

runWeatherAgent(query)
  .then(result => {
    console.log(result.message || JSON.stringify(result, null, 2));
  })
  .catch(error => {
    console.error(error.message);
    process.exit(1);
  });
