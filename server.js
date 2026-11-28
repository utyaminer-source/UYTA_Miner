import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { verifyInitData } from "./src/auth.js";
import { adsKeyOk } from "./src/ads-key.js";
import { createBot } from "./src/bot.js";
import { BRAND, MAX_REQUESTS_PER_MINUTE, PAYMENT_SWEEP_MS, PRICE } from "./src/config.js";
import { openDb } from "./src/db.js";
import * as game from "./src/game.js";
import { iconPng } from "./src/icon.js";
import { createPay } from "./src/pay.js";
import { createPrice } from "./src/price.js";
import { createTonApi } from "./src/ton.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");

const env = process.env;
const BOT_TOKEN = env.BOT_TOKEN ?? "";
const BOT_USERNAME = env.BOT_USERNAME || BRAND.username;
const PUBLIC_URL = (env.PUBLIC_URL ?? "").replace(/\/+$/, "");
// The webhook secret is re-registered with Telegram at every start, so a random one is fine when none is given.
const WEBHOOK_SECRET = env.WEBHOOK_SECRET || crypto.randomBytes(24).toString("hex");
const ADMIN_IDS = (env.ADMIN_IDS ?? "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
const PORT = Number(env.PORT) || 3000;
// Optional: players must join these public channels before they can use the app, for example "@mychannel,@mygroup".
const FORCE_CHANNELS = (env.FORCE_CHANNELS ?? "")
  .split(",")
  .map((c) => c.trim())
  .filter((c) => /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(c));

const TON_TESTNET = env.TON_TESTNET === "1";
game.runtime.envDepositAddress = (env.TON_DEPOSIT_ADDRESS ?? "").trim();
game.runtime.testnet = TON_TESTNET;

if (!BOT_TOKEN) console.warn("[server] BOT_TOKEN is not set. Nobody can log in until you set it.");
if (!ADMIN_IDS.length) console.warn("[server] ADMIN_IDS is not set. Nobody can use the admin commands.");

const db = await openDb({ mongoUri: env.MONGODB_URI, file: path.join(ROOT, "data", "db.json") });
game.init(db);

const tonApiBase = env.TONAPI_BASE || (TON_TESTNET ? "https://testnet.tonapi.io" : "https://tonapi.io");
const tonApi = createTonApi({ base: tonApiBase, key: env.TONAPI_KEY ?? "" });
// Prices always come from mainnet markets, also when TON_TESTNET is on (a testnet has no market).
game.runtime.price = createPrice({ base: env.TONAPI_BASE_PRICE || "https://tonapi.io", key: env.TONAPI_KEY ?? "" });
const pay = createPay({ tonApi });

const bot = BOT_TOKEN
  ? createBot({ token: BOT_TOKEN, username: BOT_USERNAME, publicUrl: PUBLIC_URL, adminIds: ADMIN_IDS, webhookSecret: WEBHOOK_SECRET, pay, extraChannels: FORCE_CHANNELS })
  : null;

// ------------------------------- http helpers --------------------------------

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

function json(res, status, body) {
  const data = JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(data);
}

function readBody(req, limit = 20_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new game.GameError("Request too large."));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new game.GameError("Bad request."));
      }
    });
    req.on("error", reject);
  });
}

// The app page is 160 KB. It is compressed once (brotli / gzip, about 5x smaller) and kept in memory, and the phone only
// asks "did it change?" (ETag) when it opens the app again. That is what makes the app open fast on a slow mobile network.
const staticCache = new Map(); // file -> { mtimeMs, raw, gz, br, etag }
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg"]);

function loadStatic(file, cb) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return cb(null);
    const hit = staticCache.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs) return cb(hit);
    fs.readFile(file, (err2, raw) => {
      if (err2) return cb(null);
      const ext = path.extname(file);
      const packed = COMPRESSIBLE.has(ext) && raw.length > 1024;
      const entry = {
        mtimeMs: st.mtimeMs,
        raw,
        gz: packed ? zlib.gzipSync(raw, { level: 9 }) : null,
        br: packed ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : null,
        etag: '"' + crypto.createHash("sha1").update(raw).digest("hex").slice(0, 20) + '"',
      };
      staticCache.set(file, entry);
      cb(entry);
    });
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "/index.html" : pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end();
  }
  loadStatic(file, (c) => {
    if (!c) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("Not found");
    }
    const ext = path.extname(file);
    const head = {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "cache-control": ext === ".html" ? "no-cache" : "public, max-age=3600",
      "x-content-type-options": "nosniff",
      etag: c.etag,
      vary: "accept-encoding",
    };
    if (req.headers["if-none-match"] === c.etag) {
      res.writeHead(304, head);
      return res.end();
    }
    const accept = String(req.headers["accept-encoding"] ?? "");
    let body = c.raw;
    if (c.br && /\bbr\b/.test(accept)) { body = c.br; head["content-encoding"] = "br"; }
    else if (c.gz && /\bgzip\b/.test(accept)) { body = c.gz; head["content-encoding"] = "gzip"; }
    head["content-length"] = body.length;
    res.writeHead(200, head);
    res.end(body);
  });
}

// ------------------------------- channel gate --------------------------------

const joinedUntil = new Map(); // userId -> { until, key }  (key = the channel list that was checked)
const isStaff = async (id) => ADMIN_IDS.includes(id) || (await game.getSettings()).admins.includes(id);

async function missingChannels(userId) {
  if (!bot) return [];
  const settings = await game.getSettings();
  if (!settings.joinEnabled) return []; // /noneedchanneljoin
  const channels = [...new Set([...FORCE_CHANNELS, ...settings.channels])];
  if (!channels.length || (await isStaff(userId))) return [];
  const key = channels.join(",");
  const cached = joinedUntil.get(userId);
  if (cached && cached.key === key && cached.until > Date.now()) return [];
  const missing = [];
  // all channels at the same time, and never more than 3 seconds of waiting for Telegram (then it counts as "cannot check", like before)
  const answers = await Promise.all(
    channels.map((chan) =>
      Promise.race([game.hooks.checkMember(chan, userId), new Promise((r) => setTimeout(() => r(null), 3000))]).catch(() => null),
    ),
  );
  channels.forEach((chan, i) => {
    const joined = answers[i];
    if (joined === false) missing.push(chan);
    if (joined === null) console.warn(`[gate] cannot check ${chan}. Is the bot an admin of that channel?`); // fail open
  });
  if (!missing.length) joinedUntil.set(userId, { until: Date.now() + 5 * 60_000, key });
  return missing;
}

// ------------------------------- rate limit ---------------------------------

const hits = new Map(); // userId -> times of the requests of the last minute
function overLimit(id) {
  const now = Date.now();
  const a = (hits.get(id) ?? []).filter((t) => now - t < 60_000);
  a.push(now);
  hits.set(id, a);
  return a.length > MAX_REQUESTS_PER_MINUTE;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, a] of hits) if (!a.length || now - a[a.length - 1] > 120_000) hits.delete(k);
}, 5 * 60_000).unref();

const bannedBody = async () => ({ error: "Your account is blocked.", code: "banned", support: (await game.getSettings()).support || "" });

// ----------------------------------- API -------------------------------------

async function handleApi(req, res, pathname, query) {
  const auth = verifyInitData(req.headers["x-init-data"], BOT_TOKEN);
  if (!auth) return json(res, 401, { error: "Please open the app from Telegram." });
  // A friend who came with a direct Mini App link (t.me/<bot>/app?startapp=ref_<id>) never pressed /start in the bot, so the
  // inviter is read here. ensureUser only uses it for a brand-new account, never for yourself.
  const refMatch = /^ref_(\d{3,15})$/.exec(auth.startParam || "");
  const me = await game.ensureUser(auth.user, refMatch ? { ref: Number(refMatch[1]) } : {});
  const id = me.id;
  if (me.banned) return json(res, 403, await bannedBody());
  if (overLimit(id) && !(await isStaff(id))) return json(res, 429, { error: "Too many requests. Please slow down.", code: "slow_down" });
  // Maintenance (admin: /maintainpopupon): only /api/state still answers (it carries maintenance: true, so the app shows the maintenance screen).
  // Everything else is closed, so the screen can not be bypassed. The channel check is skipped, the maintenance screen comes first.
  const maintenance = (await game.getSettings()).maintenance;
  if (maintenance && pathname !== "/api/state") return json(res, 503, { error: "The app is under maintenance. Please come back soon.", code: "maintenance" });
  const missing = maintenance ? [] : await missingChannels(id);
  if (missing.length) {
    return json(res, 403, { error: "Join our channel first.", code: "join_required", channels: missing.map((c) => ({ name: c, url: "https://t.me/" + c.slice(1) })) });
  }
  const body = req.method === "POST" ? await readBody(req) : {};

  switch (pathname) {
    case "/api/state":
      return json(res, 200, await game.stateFor(id));
    case "/api/quote":
      return json(res, 200, { quote: await game.quote(body.ton) });
    case "/api/lang":
      await game.setLang(id, String(body.lang ?? ""));
      return json(res, 200, { state: await game.stateFor(id) });
    case "/api/wallet":
      await game.setWallet(id, body.address);
      return json(res, 200, { state: await game.stateFor(id) });
    case "/api/pay/prepare":
      return json(res, 200, { payment: await pay.prepare(id, body.ton) });
    case "/api/pay/check": {
      const order = await pay.checkOne(id, String(body.id ?? ""));
      return json(res, 200, { order, state: await game.stateFor(id) });
    }
    case "/api/pay/cancel": // the player cancelled in his wallet: quiet, no message to anybody
      return json(res, 200, { ok: await game.cancelOrder(id, String(body.id ?? "")) });
    case "/api/refund":
      await game.requestRefund(id, String(body.id ?? ""));
      return json(res, 200, { state: await game.stateFor(id) });
    // ---- mining
    case "/api/mine/start":
      await game.startMining(id);
      return json(res, 200, { state: await game.stateFor(id) });
    case "/api/mine/claim": {
      const claimed = await game.claimMining(id);
      return json(res, 200, { claimed, state: await game.stateFor(id) });
    }
    // ---- NFT shop (pay with TON, get a random NFT; the payment is checked with /api/pay/check like every order)
    case "/api/nft/prepare":
      return json(res, 200, { payment: await pay.prepareNft(id) });
    // ---- account verification (pay once in TON; the payment is checked with /api/pay/check like every order)
    case "/api/verify/prepare":
      return json(res, 200, { payment: await pay.prepareVerify(id) });
    // ---- ads (Mine tab → Watch ad)
    case "/api/ad/start":
      await game.adStart(id);
      return json(res, 200, { ok: true });
    case "/api/ad/claim": {
      const r = await game.adClaim(id, String(body.source ?? ""));
      return json(res, 200, { ...r, state: await game.stateFor(id) });
    }
    case "/api/withdraw":
      await game.requestWithdraw(id, body.amount);
      return json(res, 200, { state: await game.stateFor(id) });
    case "/api/withdraw/cancel":
      await game.cancelWithdraw(id, String(body.id ?? ""));
      return json(res, 200, { state: await game.stateFor(id) });
    // ---- live price chart: ?range=1h|24h|7d
    case "/api/chart":
      return json(res, 200, await game.runtime.price.chart(String(query.get("range") ?? "")));
    default:
      return json(res, 404, { error: "Not found." });
  }
}

// ---------------------------------- server -----------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const pathname = url.pathname;
  try {
    if (pathname === "/health") {
      const price = game.runtime.price.peek();
      return json(res, 200, { ok: true, db: db.kind, bot: Boolean(bot), payments: Boolean(await pay.adminAddress()), price: Boolean(price) });
    }

    // TonConnect: wallets read the app name and icon from here
    if (pathname === "/tonconnect-manifest.json") {
      const origin = PUBLIC_URL || `https://${req.headers.host}`;
      return json(res, 200, { url: origin, name: BRAND.name, iconUrl: `${origin}/icon.png` });
    }
    if (pathname === "/icon.png") {
      res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" });
      return res.end(iconPng(180));
    }

    if (pathname === "/bot" && req.method === "POST") {
      if (!bot || req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET) {
        res.writeHead(403);
        return res.end();
      }
      const update = await readBody(req, 200_000);
      res.writeHead(200);
      res.end("ok");
      void bot.handleUpdate(update);
      return;
    }

    // AdsGram Reward URL: AdsGram's server calls it (GET, no Telegram login) after a user watched a rewarded ad to the end.
    if (pathname === "/api/adsgram") {
      if (!adsKeyOk(url.searchParams.get("key"))) return json(res, 403, { ok: false, error: "forbidden" });
      const uid = Number(url.searchParams.get("uid") || url.searchParams.get("userid") || url.searchParams.get("userId"));
      if (!Number.isSafeInteger(uid) || uid <= 0) return json(res, 400, { ok: false, error: "bad user" });
      const result = await game.payAdFromCallback(uid);
      console.log(`[ads] adsgram reward ${uid}: ${result}`);
      return json(res, 200, { ok: true, result });
    }

    if (pathname.startsWith("/api/")) return await handleApi(req, res, pathname, url.searchParams);

    if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, pathname);
    res.writeHead(405);
    res.end();
  } catch (err) {
    if (err instanceof game.GameError) return json(res, 400, { error: err.message, code: err.code, vars: err.vars });
    console.error("[server] error:", err);
    json(res, 500, { error: "Something went wrong. Please try again." });
  }
});

server.listen(PORT, () => {
  console.log(`[server] ${BRAND.name} running on port ${PORT} (db: ${db.kind})`);
  void bot?.setup();
  void game.runtime.price.get(); // warm up the live price
  // Free hosting (for example Render) puts a server to sleep after about 15 minutes without visitors, and the next Telegram message then
  // waits for a slow start. A small visit to our own public address every 10 minutes keeps it awake. Turn it off with KEEP_ALIVE=0.
  if (/^https:\/\//.test(PUBLIC_URL) && env.KEEP_ALIVE !== "0") {
    setInterval(() => void fetch(`${PUBLIC_URL}/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => {}), 10 * 60_000).unref();
  }
  // Keeps reading the price all day, so the chart has live points even when nobody has the app open
  setInterval(() => void game.runtime.price.get().catch(() => {}), PRICE.refreshMs).unref();
  // Finds payments on the blockchain, also when the buyer already closed the app
  const paySweep = () => pay.sweep().catch((err) => console.error("[pay] sweep failed:", err.message));
  setInterval(paySweep, PAYMENT_SWEEP_MS).unref();
});

process.on("unhandledRejection", (err) => console.error("[server] unhandled rejection:", err));
