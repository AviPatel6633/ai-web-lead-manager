import { createApp } from "./app.js";
import { loadConfig, loadEnvFile } from "./config.js";

loadEnvFile();
const config = loadConfig();
const app = createApp({ config });

app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port} (AI service: ${config.aiServiceUrl})`);
});
