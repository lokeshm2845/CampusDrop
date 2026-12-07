// local / any long-running host:  npm start
import app from './app.js';
import { config } from './config.js';
import { backend } from './kv.js';

app.listen(config.port, () => {
  console.log(`CampusDrop running on http://localhost:${config.port}  (mcp: ${config.mode}, store: ${backend})`);
  if (config.mode === 'live' && !config.allowRealOrders) {
    console.log('live mode: search/menu/cart hit real Swiggy MCP, placing orders is simulated');
  }
});
