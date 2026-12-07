// reads .env if it's there (node >= 20.12 has this built in, so no dotenv)
try {
  process.loadEnvFile();
} catch {
  // no .env file -> just use defaults
}

const env = process.env;

// show times in IST even on a UTC server (Vercel sets TZ to UTC). Node picks up TZ changes at runtime.
env.TZ = env.APP_TZ || 'Asia/Kolkata';

export const config = {
  mode: env.MODE === 'live' ? 'live' : 'mock',
  port: Number(env.PORT) || 5173,
  mcpBase: (env.SWIGGY_MCP_BASE || 'https://mcp.swiggy.com').replace(/\/$/, ''),
  token: env.SWIGGY_ACCESS_TOKEN || '',
  dropAddressId: env.DROP_ADDRESS_ID || 'addr_dropA',
  allowRealOrders: env.ALLOW_REAL_ORDERS === 'true',
  campus: {
    name: env.CAMPUS_NAME || "SVKM's NMIMS MPSTME Shirpur",
    lat: Number(env.CAMPUS_LAT) || 21.3487,
    lng: Number(env.CAMPUS_LNG) || 74.8797,
  },
};

// drop points = where the rider stops. one per hostel cluster.
// in the pilot these would be a shelf/locker near the main gate run by a campus captain
export const hostels = [
  { id: 'h-a', name: 'Hostel A (Boys)', dropPoint: 'Main Gate shelf - Bay 1', walkMin: 3 },
  { id: 'h-c', name: 'Hostel C (Girls)', dropPoint: 'Girls hostel reception desk', walkMin: 1 },
  { id: 'h-pg', name: 'PG Block / Day scholars', dropPoint: 'Library side gate - Bay 2', walkMin: 4 },
];
