// The secret part of the AdsGram Reward URL. It is made from the bot token, so no new setting is needed
// and it stays the same after every restart and update.
import crypto from "node:crypto";

export function adsCallbackKey() {
  const secret = process.env.BOT_TOKEN || "";
  if (!secret) return "";
  return crypto.createHmac("sha256", secret).update("utya-adsgram-reward-v1").digest("hex").slice(0, 32);
}

export function adsKeyOk(given) {
  const key = adsCallbackKey();
  if (!key || !given || given.length !== key.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

/** The URL to paste into the AdsGram reward block ([userId] is filled in by AdsGram). */
export function adsRewardUrl(publicUrl) {
  const base = String(publicUrl || "").replace(/\/+$/, "") || "https://YOUR-APP-URL";
  return `${base}/api/adsgram?uid=[userId]&key=${adsCallbackKey()}`;
}
