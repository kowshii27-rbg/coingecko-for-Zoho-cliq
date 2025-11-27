const express = require("express");
const axios = require("axios");

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware to parse incoming JSON payloads (required for /api/alert)
app.use(express.json());

// Simple in-memory cache (15 seconds) for external API calls
// Note: For production, consider a more robust caching solution like Redis.
const cache = new Map();

// --- Configuration Maps ---

const symbolMap = {
  btc: "bitcoin",
  eth: "ethereum",
  sol: "solana",
  xrp: "ripple",
  bnb: "binancecoin",
  ada: "cardano",
  doge: "dogecoin",
  dot: "polkadot",
  ltc: "litecoin",
  shib: "shiba-inu",
  trx: "tron",
  avax: "avalanche",
  matic: "polygon",
  atom: "cosmos",
  usdt: "tether",
  usdc: "usd-coin",
};

const fiatMap = {
  usd: "usd",
  inr: "inr",
  eur: "eur",
  gbp: "gbp",
  jpy: "jpy"
};

function resolveCoin(coin) {
  coin = coin.toLowerCase();
  return symbolMap[coin] || coin; 
}

function getSentiment(change24h) {
  if (change24h > 5) return "Very Bullish 🚀";
  if (change24h > 0) return "Bullish 🙂";
  if (change24h === 0) return "Neutral 😐";
  if (change24h > -5) return "Bearish 😕";
  return "Very Bearish 🔻";
}
// --- Alert Management Endpoint (Preserved from previous turn) ---

// Simple in-memory DB to store user-defined alerts
let alerts = []; 

// POST route to add a new price alert
app.post("/api/alert", async (req, res) => {
  const { coin, target, user } = req.body;

  // Basic validation to ensure required fields are present
  if (!coin || !target || !user) {
    return res.status(400).json({ error: "coin, target, user required" });
  }

  // Add the new alert to the in-memory array
  alerts.push({
    coin,
    target: parseFloat(target), // Convert the target value to a floating-point number
    user,
  });

  console.log("Alert added:", alerts);

  // Respond with a success message and the current list of alerts
  res.json({ success: true, alerts });
});


// --- Crypto Data Endpoints ---

/**
 * 1. Get Crypto Price
 * Fetches price and 24h change for given coin IDs. Uses a 15-second in-memory cache.
 * URL: /api/price?ids=bitcoin,ethereum&vs=usd
 */
app.get("/api/price", async (req, res) => {
  const ids = (req.query.ids || "bitcoin").toLowerCase();
  const vs_currency = (req.query.vs || "usd").toLowerCase();
  const cacheKey = `${ids}:${vs_currency}`;

  // Check cache (15-second TTL)
  if (cache.has(cacheKey)) {
    const { data, timestamp } = cache.get(cacheKey);
    if (Date.now() - timestamp < 15000) {
      console.log(`Cache HIT for ${cacheKey}`);
      return res.json({ source: "cache", data });
    }
    // Cache expired, will fetch new data below
    console.log(`Cache EXPIRED for ${cacheKey}`);
  }

  try {
    // Note: If you encounter issues with rate limiting, consider adding an API Key if CoinGecko provides one.
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=${vs_currency}&include_24hr_change=true`;
    console.log(`Fetching new data from API for ${cacheKey}`);
    
    // Using simple fetch, which is available in Node.js 18+ or requires node-fetch library
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("CoinGecko API Error during price fetch");
    }

    const data = await response.json();

    // Save to cache
    cache.set(cacheKey, { data, timestamp: Date.now() });

    res.json({ source: "api", data });
  } catch (err) {
    console.error(`Error processing /api/price: ${err.message}`);
    res.status(500).json({ error: "Failed to fetch price data." });
  }
});

/**
 * 2. Get Top 20 Coins — Market Data
 * Fetches the top 20 cryptocurrencies ordered by market cap.
 * URL: /api/market
 */
app.get("/api/market", async (req, res) => {
  try {
    const response = await fetch(
      // Fetching top 20, ordered by market cap descending
      "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=20&page=1"
    );

    if (!response.ok) throw new Error("CoinGecko API Error during market fetch");

    const data = await response.json();
    res.json({ data });
  } catch (err) {
    console.error(`Error processing /api/market: ${err.message}`);
    res.status(500).json({ error: "Failed to fetch market data." });
  }
});

/**
 * 3. Get Coin Details
 * Fetches comprehensive details for a single coin ID (e.g., description, links, charts).
 * URL: /api/coin?id=ethereum
 */
app.get("/api/coin", async (req, res) => {
  const id = req.query.id || "bitcoin";

  try {
    const url = `https://api.coingecko.com/api/v3/coins/${id}`;
    const response = await fetch(url);

    if (!response.ok) throw new Error(`CoinGecko API Error fetching details for ${id}`);

    const data = await response.json();
    res.json({ data });
  } catch (err) {
    console.error(`Error processing /api/coin: ${err.message}`);
    res.status(500).json({ error: "Failed to fetch coin details." });
  }
});

/**
 * 4. Search Coin
 * Allows searching for coins by name or symbol.
 * URL: /api/search?q=solana
 */
app.get("/api/search", async (req, res) => {
  const query = req.query.q || "";

  try {
    // Only proceed if a query is present
    if (!query) {
      return res.status(400).json({ error: "Query parameter 'q' is required for search." });
    }

    const url = `https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(query)}`;
    const response = await fetch(url);

    if (!response.ok) throw new Error("CoinGecko API Error during search");

    const data = await response.json();
    res.json({ data });
  } catch (err) {
    console.error(`Error processing /api/search: ${err.message}`);
    res.status(500).json({ error: "Failed to perform search." });
  }
});

/**
 * 5. Get Market Chart Data
 * Returns price history (timestamps + prices) and generates a text sparkline.
 * URL: /api/chart?coin=bitcoin&days=7
 */
app.get("/api/chart", async (req, res) => {
  const coin = req.query.coin || "bitcoin";
  const days = req.query.days || 7;

  try {
    const url = `https://api.coingecko.com/api/v3/coins/${coin}/market_chart?vs_currency=usd&days=${days}`;
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("CoinGecko API Error during chart fetch");
    }

    const data = await response.json();

    // The API returns a 2D array: [[timestamp, price], ...]
    // Extract only the price numbers
    const rawPrices = data.prices.map(p => p[1]);

    // Sparkline characters for visualization
    const sparkChars = [" ","▂","▃","▄","▅","▆","▇","█"];

    const min = Math.min(...rawPrices);
    const max = Math.max(...rawPrices);
    const range = max - min || 1; // Avoid division by zero if all prices are the same

    // Generate the sparkline string
    let spark = rawPrices
      .map(v => {
        // Map price value to an index between 0 and 7
        const idx = Math.floor(((v - min) / range) * 7);
        return sparkChars[idx];
      })
      .join("");

    const lastPrice = rawPrices[rawPrices.length - 1];

    res.json({
      success: true,
      sparkline: spark,
      lastPrice,
      coin
    });

  } catch (err) {
    console.error(`Error processing /api/chart: ${err.message}`);
    res.status(500).json({ error: "Failed to fetch chart data." });
  }
});

/**
 * 6. Currency Conversion
 * Converts an amount from one currency/coin to another.
 * URL: /api/convert?amount=1&from=btc&to=usd
 */
app.get("/api/convert", async (req, res) => {
  const amount = parseFloat(req.query.amount || "1");

  let from = req.query.from?.toLowerCase() || "btc";
  let to = req.query.to?.toLowerCase() || "usd";

  // Resolve crypto symbols (btc → bitcoin)
  const fromCrypto = symbolMap[from];
  const toCrypto = symbolMap[to];

  // Convert identifiers to CoinGecko IDs or fiat codes
  const fromID = fromCrypto || from; 
  const toID = toCrypto || to;

  // Build API URL
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${fromID}&vs_currencies=${toID}`;

  try {
    const response = await fetch(url);
    const data = await response.json();

    // Extract the rate from the nested CoinGecko response object
    const rate = data[fromID]?.[toID];

    if (!rate) {
      // Check if both 'from' and 'to' are fiat (CoinGecko only converts crypto to fiat)
      if (fiatMap[fromID] && fiatMap[toID]) {
        return res.json({ 
          amount,
          from: fromID,
          to: toID,
          rate: 1.0, // Treat fiat-to-fiat as 1:1 if not found via API
          converted: amount,
          note: "Fiat-to-fiat conversion assumed 1:1 since the primary API doesn't support it directly."
        });
      }
      return res.json({ error: "Invalid currency pair or CoinGecko ID not found." });
    }

    return res.json({
      amount,
      from: fromID,
      to: toID,
      rate,
      converted: amount * rate,
    });

  } catch (err) {
    return res.status(500).json({ error: "Failed to perform currency conversion." });
  }
});

app.get("/api/analyze", async (req, res) => {
  try {
    let coin = req.query.coin;

    if (!coin) {
      return res.status(400).json({
        success: false,
        error: "Coin parameter is required → /api/analyze?coin=bitcoin"
      });
    }

    // Normalize coin
    coin = symbolMap[coin.toLowerCase()] || coin.toLowerCase();

    const url = `https://api.coingecko.com/api/v3/coins/${coin}?localization=false&market_data=true`;

    const cg = await axios.get(url);
    const m = cg.data.market_data;

    const sentiment = getSentiment(m.price_change_percentage_24h);

    return res.json({
      success: true,
      coin: cg.data.name,
      symbol: cg.data.symbol.toUpperCase(),
      price_usd: m.current_price.usd,
      change_24h: m.price_change_percentage_24h,
      volume_usd: m.total_volume.usd,
      market_cap_usd: m.market_cap.usd,
      sentiment
    });

  } catch (err) {
    if (err.response && err.response.status === 404) {
      return res.status(404).json({
        success: false,
        error: `Coin ID '${req.query.coin}' not found on CoinGecko.`
      });
    }

    return res.status(500).json({
      success: false,
      error: "Could not fetch coin data",
      details: err.message
    });
  }
});
app.get("/api/news", async (req, res) => {
  try {
    const url = "https://cryptopanic.com/api/developer/v2/posts/?auth_token=30b4280ac0b3a5ff848aeb9cdae67a5a03b6e945&public=true";

    // Axios handles HTTPS better than fetch
    const response = await axios.get(url);

    if (!response.data.results || response.data.results.length === 0) {
      return res.status(500).json({ error: "No news results from Cryptopanic" });
    }

    const articles = response.data.results.slice(0, 5).map(n => ({
      title: n.title,
      url: n.url,
      source: n.source.title
    }));

    res.json({ success: true, articles });

  } catch (err) {
    console.error("News fetch error:", err.response?.data || err.message);
    res.status(500).json({ error: "Unable to fetch crypto news" });
  }
});

// --- Server Startup ---

app.listen(PORT, () =>
  console.log(`🚀 Server running at http://localhost:${PORT}`)
);