import { createApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = createApp({ config });

app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port} (AI service: ${config.aiServiceUrl})`);
});
