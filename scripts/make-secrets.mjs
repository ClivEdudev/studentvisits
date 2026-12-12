// Prints fresh random values for the Netlify environment variables. Run once: npm run secrets
import crypto from "node:crypto";
const r = (n) => crypto.randomBytes(n).toString("base64url");
console.log(`SV_DATA_KEY=${crypto.randomBytes(32).toString("base64")}
SV_SESSION_SECRET=${r(48)}
SV_DOOR_SECRET=${r(48)}
SV_SETUP_KEY=${r(32)}`);
