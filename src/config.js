// Everything you may want to change lives here. Prices are NEVER written here: they come live from the market (src/price.js).

export const BRAND = {
  name: "UTYA Miner",
  username: "UTYA_miner_bot",
  // Short name of the Mini App in BotFather (/newapp): invite links open https://t.me/UTYA_miner_bot/app directly.
  appShortName: "app",
  // Set the environment variable UTYA_OFFICIAL=1 ONLY if you really are the Utya project (or have its written permission).
  // Then the app and the bot say "official". Otherwise they say "independent service, not affiliated" (the truth for everybody else).
  official: process.env.UTYA_OFFICIAL === "1",
};

/** The token that is sold. A real jetton on TON, traded on DeDust. */
export const TOKEN = {
  name: "Utya",
  symbol: "UTYA",
  network: "TON",
  // the same address in two notations (raw / user friendly)
  jettonRaw: "0:5a0a05303a873a80708d967fe82736f4995b3bf581bbc18a1abe1fa8d48b5a9d",
  jettonFriendly: "EQBaCgUwOoc6gHCNln_oJzb0mVs79YG7wYoavh-o1ItaneLA",
};

/** First values; an admin changes them later with /setmin /setmax /setfee /setdelivery. */
export const DEFAULTS = {
  minTon: 1, // smallest order, in TON
  maxTon: 500, // largest order, in TON
  feePct: 0, // service fee in percent. It is always shown to the buyer before paying.
  deliveryHours: 24, // what the app promises: "UTYA is sent within this time"
};

/** Mining. The mined UTYA is paid by YOU (the operator) from your own wallet when you approve a withdrawal, so keep the rate low. */
export const MINING = {
  sessionHours: 4, // one session; the user comes back, claims, and starts the next one
  sessionMs: 4 * 3600_000,
  // first values; an admin changes them later with /setminerate and /setminwithdraw
  ratePerHour: 1, // UTYA per hour for every user
  minWithdraw: 100, // smallest withdrawal, in UTYA
  maxOpenWithdrawals: 2, // withdrawal requests one user may have waiting at the same time
};

/**
 * NFT ducks. A player buys a MYSTERY NFT with TON (the price below) and gets ONE random duck, inside the app.
 * Every duck gives a MINING BOOST: the speed of every new mining session goes up by boostPct percent. Boosts of all owned ducks add up.
 * A session that already runs keeps its old speed.
 * The TON goes to your payment wallet (same as the UTYA purchases). The NFT is given automatically when the payment is found on the blockchain.
 *
 * weight = how often the duck is drawn (a duck with weight 55 of a total 100 comes 55% of the time). The app shows these chances.
 * Change price / weights / boostPct freely. Do NOT change an id once players own it. `art` picks the picture drawn in the app (public/index.html).
 */
export const NFT = {
  priceTon: 5, // first value; an admin changes it later with /setnftprice
  supply: 1000, // how many mystery NFTs can be sold in total (then the shop shows "sold out")
  maxPerUser: 20, // most NFTs one player can own
  items: [
    { id: "copper", art: "copper", name: "Copper Rookie", rarity: "common", boostPct: 10, weight: 55 },
    { id: "steel", art: "steel", name: "Steel Mallard", rarity: "rare", boostPct: 25, weight: 28 },
    { id: "pharaoh", art: "pharaoh", name: "Pharaoh Duck", rarity: "epic", boostPct: 50, weight: 12 },
    { id: "crystal", art: "crystal", name: "Crystal Duck", rarity: "legendary", boostPct: 100, weight: 4 },
    { id: "nebula", art: "nebula", name: "Nebula Duck", rarity: "mythic", boostPct: 200, weight: 1 },
  ],
};

/**
 * Account verification: a player pays a ONE-TIME fee in TON (the same payment wallet as every other order) and his account is marked "verified".
 * While verification is required (admin: /verifyon /verifyoff), only verified accounts can request a withdrawal.
 * The verification is given automatically when the payment is found on the blockchain.
 */
export const VERIFY = {
  priceTon: 0.5, // first value; an admin changes it later with /setverifyprice
  required: true, // first value; an admin changes it later with /verifyon /verifyoff
};

/** Referrals: a friend counts when he opens the bot with your link AND connects his own TON wallet. */
/**
 * Ads (AdsGram + Monetag). Every value is changed from the bot: /ads, /adsmode, /setadreward, /setadlimit, /setwalletad,
 * /setopenad, /setadsblock, /setmonetag. Block / zone ids are empty until they are set with the bot.
 */
export const ADS = {
  reward: 0.5, // UTYA per watched rewarded ad (Mine tab → Watch ad), paid into the mined balance
  dailyLimit: 20, // rewarded ads per user per day
  walletCooldownMin: 5, // minutes between two Wallet ads for the same user (-1 = no Wallet ad, 0 = every time)
  openAdSec: 7, // one automatic ad this many seconds after the Mini App opens (0 = off)
  minWatchMs: 8_000, // an ad must have been open this long before the app may claim it
  gapMs: 15_000, // shortest time between two paid ads for the same user
};

export const REFERRAL = {
  bonusUtya: 5, // paid to the inviter, once per friend, into his mined balance (admin: /setrefbonus)
};

/** The price chart: how far back each range goes and how many points the app gets at most. */
export const CHART = {
  ranges: {
    "1h": { ms: 3600_000, points: 120 },
    "24h": { ms: 24 * 3600_000, points: 144 },
    "7d": { ms: 7 * 24 * 3600_000, points: 168 },
  },
  defaultRange: "24h",
  historyCacheMs: 60_000, // the long history (TonAPI chart) is fetched at most this often per range
  maxTicks: 6000, // live prices kept in memory (about 25 hours at one every 15 s)
};

export const PRICE = {
  refreshMs: 15_000, // how often the live price is fetched at most
  staleMs: 5 * 60_000, // if the last good price is older than this, buying is paused (never a made-up price)
};

export const ORDER = {
  pendingMs: 30 * 60_000, // the quote is held for this long after the player pressed Pay
  lateAcceptMs: 24 * 3600_000, // a payment that arrives late is still found for this long (then it is re-quoted at the live price)
  maxOpenPerUser: 3,
};

export const PAYMENT_SWEEP_MS = 30_000; // how often the server looks for payments on the blockchain
export const MAX_REQUESTS_PER_MINUTE = 90; // per player; far more than the app ever sends
export const LANGS = ["en", "ar", "ru"]; // English, Arabic, Russian
