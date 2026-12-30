/**
 * AgentFuel402 — B2B, E-Commerce & Developer Consumable Data Factory
 * Zero-Cold-Start Cloudflare Edge Worker
 * Multi-Chain x402 Protocol V2 (Base Mainnet + Solana Mainnet) + MCP JSON-RPC 2.0 + Stripe Instant Delivery
 */

import { BUNDLE_ZIPS } from "./bundles.js";
import {
  API_KEY_PLANS,
  BUNDLE_SKUS,
  DATA_PACK_PLANS,
  STORE_PRODUCTS,
  resolveStoreProduct,
  authenticateBearerApiKey,
  createStripeCheckoutSession,
  hasSigningSecretConfigured,
  signKuroxToken,
  signStatelessPassToken,
  verifyCheckoutSessionAndMint,
  verifyKuroxToken,
  decodeBase64ToBytes,
  escapeHtml,
  renderFulfillmentHtml,
  verifyStripeWebhookSignature,
} from "./stripe_billing.js";
import {
  getStoreDataset,
  baseAlphaToCsv,
  b2bLeadsToCsv,
  buildStoreCatalogResponse,
  validateAuditTarget,
  runInstantSecurityAudit,
  verifyAndRenderSignedAuditBadge,
  renderAuditCertificateHtml,
  renderStoreHtml,
} from "./store_engine.js";
import {
  ALLOWED_INTERNAL_REALMS,
  DEFAULT_STRIPE_PROFILE_ID,
  MPP_PASS_PLANS,
  STRIPE_MIN_USD_CENTS,
  buildStripeChargeChallenge,
  extractPaymentSchemeHeader,
  normalizeCredentialObject,
  parsePaymentCredentialToken,
  resolveStripeProfileId,
  settleStripeMppCredential,
  toBase64Utf8,
  verifyInternalMppRelayRequest,
  verifyStripeChallengeAndCredential,
} from "./stripe_mpp.js";

const MERCHANT_BASE = "0x80E0Ae84679b7f11bE171DaADd492FBECf628cd6";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SOLANA_NETWORK = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MERCHANT_SOLANA_OWNER = "9wuMysgXwNhtQeqJgGByAiMYc4EjzZ5wUSmnjrrt3ffh";
const MERCHANT_SOLANA_ATA = "DD3A7jaXFeHcif9eYj6Vhomuxypat5Yxi8ow6wxz27yL";
const SOLANA_FEE_PAYER = "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww";
const PAYAI_FACILITATOR = "https://facilitator.payai.network";

const ROUTE_CONFIGS = {
  "/v1/fuel/b2b-intent-leads": {
    name: "B2B Buying Intent Leads",
    amountMicro: 10000, // $0.010 USDC
    priceDisplay: "$0.010 USDC",
    description: "Aggregates live B2B startup launches from Hacker News Show HN (via Algolia HN API / Firebase fallback) with word-boundary tech-stack tagging, category filtering, domain, and observed engagement metrics.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", description: "Filter category: all, ai, devtools, saas, fin, ecommerce", default: "all" },
        limit: { type: "integer", description: "Maximum lead signals to return (1-25)", default: 10 }
      }
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        feed: { type: "string" },
        timestamp_ms: { type: "integer" },
        count: { type: "integer" },
        leads: { type: "array" }
      }
    }
  },
  "/v1/fuel/llm-clean-markdown": {
    name: "LLM Clean Markdown Sanitizer",
    amountMicro: 5000, // $0.005 USDC
    priceDisplay: "$0.005 USDC",
    description: "Accepts any public URL, strips navigation, scripts, ads, runs deterministic prompt-injection sanitization, and returns clean Markdown, JSON-LD, links, and token estimates.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public URL to fetch, clean, and convert to LLM Markdown", format: "uri" },
        strip_images: { type: "boolean", description: "Whether to strip image markdown tags", default: false }
      },
      required: ["url"]
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        url: { type: "string" },
        title: { type: "string" },
        markdown: { type: "string" },
        token_estimate: { type: "integer" },
        metadata: { type: "object" },
        sanitized: { type: "boolean" }
      }
    }
  },
  "/v1/fuel/ecom-price-stock": {
    name: "E-Commerce Real-Time Price & Stock",
    amountMicro: 5000, // $0.005 USDC
    priceDisplay: "$0.005 USDC",
    description: "Extracts live real-time price, currency, in-stock availability, SKU variants, and discount delta for Shopify, WooCommerce, and Schema.org product URLs.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Shopify / WooCommerce / Schema.org product URL", format: "uri" }
      },
      required: ["url"]
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        product_url: { type: "string" },
        title: { type: "string" },
        price: { type: "number" },
        currency: { type: "string" },
        in_stock: { type: "boolean" },
        discount_delta: { type: "number" },
        sku: { type: "string" }
      }
    }
  },
  "/v1/fuel/sdk-live-spec": {
    name: "SDK Live Spec & Breaking Change Monitor",
    amountMicro: 5000, // $0.005 USDC
    priceDisplay: "$0.005 USDC",
    description: "Queries live PyPI or npm metadata to return exact latest stable version, release timestamp, dependencies, license, and breaking-change warnings for AI coders.",
    inputSchema: {
      type: "object",
      properties: {
        package: { type: "string", description: "Package name on PyPI or npm (e.g. fastapi, viem, langchain)" },
        ecosystem: { type: "string", enum: ["pypi", "npm"], default: "pypi" }
      },
      required: ["package"]
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        package: { type: "string" },
        ecosystem: { type: "string" },
        latest_version: { type: "string" },
        release_date: { type: "string" },
        license: { type: "string" },
        breaking_changes: { type: "array" }
      }
    }
  },
  "/v1/fuel/reverse-engineer": {
    name: "Reverse Engineer Anything (REA) — Hidden API & Schema Extractor",
    amountMicro: 20000, // $0.020 USDC
    priceDisplay: "$0.020 USDC",
    description: "Deep reverse-engineering of target web platforms: extracts hidden internal REST/GraphQL endpoints, hydration state (__NEXT_DATA__, Redux, JSON-LD), auto-generates OpenAPI 3.1 spec and zero-scrape Python/cURL bypass code.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target webpage or web platform URL to reverse-engineer" }
      },
      required: ["url"]
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        target_url: { type: "string" },
        origin: { type: "string" },
        frameworks_detected: { type: "array" },
        discovered_endpoints: { type: "array" },
        hydration_state: { type: "object" },
        json_ld_schemas: { type: "array" },
        openapi_spec: { type: "object" },
        bypass_code: { type: "object" }
      }
    }
  }
};

// Stateless Cloudflare Worker — $5.00 USDC pass issues a 30-day HMAC-SHA256 Bearer token.
const PASS_PREPAY_CONFIG = {
  name: "AgentFuel402 30-Day Agency Pass",
  amountMicro: 5000000, // $5.000 USDC
  priceDisplay: "$5.000 USDC",
  description: "Settle $5.00 USDC once on Base or Solana to mint a stateless 30-day HMAC-SHA256 Bearer pass valid across all 5 AgentFuel402 /v1/fuel/* routes and /mcp.",
  inputSchema: { type: "object", properties: {} },
  outputSchema: {
    type: "object",
    properties: {
      status: { type: "string" },
      api_key: { type: "string" },
      expires_at: { type: "string" },
      tx_hash: { type: "string" }
    }
  }
};

// Helper: Common CORS headers
function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS, HEAD",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Payment-Authorization, X-API-Key, X-RapidAPI-Proxy-Secret, PAYMENT-SIGNATURE, X-PAYMENT, X-Payment-Signature, X-Fuel-Session, Mcp-Session-Id",
    "Access-Control-Expose-Headers": "WWW-Authenticate, Payment-Receipt, PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-Payment-Required, X-Payment-Response, X-402-Version, X-402-Amount, X-402-Payment-To, X-402-Network, X-402-Asset, X-Fuel-Calls-Remaining, X-Edge-Cache, Server-Timing, X-Kurox-Auth, X-Kurox-Tier, X-Kurox-Api-Key, X-Kurox-Api-Key-Expires, X-RapidAPI-Bypass",
    "Access-Control-Max-Age": "86400"
  };
}

function hasValidRapidApiSecret(req, env) {
  const expected = typeof env?.RAPIDAPI_PROXY_SECRET === "string" ? env.RAPIDAPI_PROXY_SECRET.trim() : "";
  const provided = req.headers.get("X-RapidAPI-Proxy-Secret") || "";
  return Boolean(expected && provided === expected);
}

function csvCell(value) {
  const str = String(value ?? "");
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function renderShieldSvg(leftLabel, rightStatus, rightColor = "#059669") {
  const lText = String(leftLabel || "Kurox Guard").slice(0, 36);
  const rText = String(rightStatus || "Verified").slice(0, 42);
  const lWidth = Math.max(76, lText.length * 7 + 16);
  const rWidth = Math.max(74, rText.length * 7 + 16);
  const totalWidth = lWidth + rWidth;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escapeHtml(lText)}: ${escapeHtml(rText)}">
  <linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
  <clipPath id="r"><rect width="${totalWidth}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${lWidth}" height="20" fill="#1e293b"/>
    <rect x="${lWidth}" width="${rWidth}" height="20" fill="${escapeHtml(rightColor)}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">
    <text x="${Math.round(lWidth / 2)}" y="14">${escapeHtml(lText)}</text>
    <text x="${lWidth + Math.round(rWidth / 2)}" y="14">${escapeHtml(rText)}</text>
  </g>
</svg>`;
}

// Helper: Build x402 V2 Challenge
const MCP_TOOL_ROUTES = {
  fuel_b2b_leads: "/v1/fuel/b2b-intent-leads",
  fuel_clean_markdown: "/v1/fuel/llm-clean-markdown",
  fuel_ecom_price_stock: "/v1/fuel/ecom-price-stock",
  fuel_sdk_spec: "/v1/fuel/sdk-live-spec",
  fuel_reverse_engineer: "/v1/fuel/reverse-engineer"
};

const ROUTE_BAZAAR_EXAMPLES = {
  "/v1/fuel/b2b-intent-leads": {
    input: { category: "ai", limit: 5 },
    output: {
      status: "success",
      feed: "/v1/fuel/b2b-intent-leads",
      timestamp_ms: 1794516545000,
      count: 1,
      leads: [{ source: "Show HN", title: "Example Show HN Launch", domain: "example.org", category: "ai", score: 42 }]
    }
  },
  "/v1/fuel/llm-clean-markdown": {
    input: { url: "https://news.ycombinator.com", strip_images: true },
    output: {
      status: "success",
      url: "https://news.ycombinator.com",
      title: "Hacker News",
      markdown: "# Hacker News\n\nClean LLM-ready content",
      token_estimate: 120,
      metadata: { sanitized: true },
      sanitized: true
    }
  },
  "/v1/fuel/ecom-price-stock": {
    input: { url: "https://scrapeme.live/shop/Bulbasaur/" },
    output: {
      status: "success",
      product_url: "https://scrapeme.live/shop/Bulbasaur/",
      title: "Bulbasaur",
      price: 63.0,
      currency: "GBP",
      in_stock: true,
      discount_delta: 0.0,
      sku: "4391"
    }
  },
  "/v1/fuel/sdk-live-spec": {
    input: { package: "fastapi", ecosystem: "pypi" },
    output: {
      status: "success",
      package: "fastapi",
      ecosystem: "pypi",
      latest_version: "0.115.0",
      release_date: "2026-10-01T00:00:00Z",
      license: "MIT",
      breaking_changes: []
    }
  },
  "/v1/fuel/reverse-engineer": {
    input: { url: "https://example.com" },
    output: {
      status: "success",
      target_url: "https://example.com",
      origin: "https://example.com",
      frameworks_detected: ["Next.js"],
      discovered_endpoints: ["/api/v1/items"],
      hydration_state: { buildId: "prod" },
      json_ld_schemas: [],
      openapi_spec: { openapi: "3.1.0" },
      bypass_code: { curl: "curl -s https://example.com/api/v1/items" }
    }
  },
  "/v1/pass/prepay": {
    input: {},
    output: {
      status: "active",
      api_key: "af402_live_1797628800_abc123def456.0123456789abcdef",
      expires_at: "2026-12-18T21:15:00.000Z",
      tx_hash: "0xabc123"
    }
  },
  "/v1/store/buy": {
    input: { sku: "base-alpha-feed", format: "json" },
    output: {
      status: "fulfilled",
      sku: "store-base-alpha-feed-v1",
      downloads: [{ format: "json", url: "https://agentfuel402.ak10082247.workers.dev/v1/store/download?token=..." }]
    }
  }
};

function buildChallengePayload(req, routePath, details, cfgOverride = null) {
  const cfg = cfgOverride || ROUTE_CONFIGS[routePath] || {
    amountMicro: 10000,
    priceDisplay: "$0.010 USDC",
    description: "AgentFuel402 Consumable Data",
    inputSchema: {},
    outputSchema: {}
  };

  const url = new URL(req.url);
  const resourceUrl = `${url.origin}${routePath}`;
  const isPost = req.method === "POST";
  const examplePair = ROUTE_BAZAAR_EXAMPLES[routePath] || {
    input: {},
    output: { status: "success" }
  };
  const inputProps = (cfg.inputSchema && cfg.inputSchema.properties) || {};
  const inputReq = (cfg.inputSchema && cfg.inputSchema.required) || [];
  const outputProps = (cfg.outputSchema && cfg.outputSchema.properties) || {
    status: { type: "string" }
  };

  const getQueryParamProps = Object.fromEntries(
    Object.entries(inputProps).map(([k, spec]) => [
      k,
      {
        type: "string",
        ...(spec && spec.description ? { description: spec.description } : {}),
        ...(spec && spec.format ? { format: spec.format } : {})
      }
    ])
  );

  const bazaarInputInfo = isPost
    ? {
        type: "http",
        method: "POST",
        bodyType: "json",
        body: examplePair.input
      }
    : {
        type: "http",
        method: "GET",
        queryParams: Object.fromEntries(
          Object.entries(examplePair.input).map(([k, v]) => [k, String(v)])
        )
      };

  const bazaarInputSchema = isPost
    ? {
        type: "object",
        properties: {
          type: { type: "string", const: "http" },
          method: { type: "string", enum: ["POST", "GET"] },
          bodyType: { type: "string", enum: ["json"] },
          body: {
            type: "object",
            properties: inputProps,
            required: inputReq,
            additionalProperties: true
          }
        },
        required: ["type", "method", "bodyType", "body"],
        additionalProperties: false
      }
    : {
        type: "object",
        properties: {
          type: { type: "string", const: "http" },
          method: { type: "string", enum: ["GET"] },
          queryParams: {
            type: "object",
            properties: getQueryParamProps,
            required: inputReq,
            additionalProperties: true
          }
        },
        required: ["type", "method", "queryParams"],
        additionalProperties: false
      };

  const bazaarExtension = {
    info: {
      input: bazaarInputInfo,
      output: {
        type: "json",
        example: examplePair.output
      }
    },
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        input: bazaarInputSchema,
        output: {
          type: "object",
          properties: {
            type: { type: "string" },
            example: {
              type: "object",
              properties: outputProps,
              required: ["status"],
              additionalProperties: true
            }
          },
          required: ["type"]
        }
      },
      required: ["input"]
    }
  };

  const challengeObj = {
    x402Version: 2,
    error: details || "Payment required to access this resource",
    resource: {
      url: resourceUrl,
      description: cfg.description,
      mimeType: "application/json"
    },
    extensions: {
      bazaar: bazaarExtension
    },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: BASE_USDC,
        amount: cfg.amountMicro.toString(),
        maxTimeoutSeconds: 300,
        payTo: MERCHANT_BASE,
        extra: { name: "USD Coin", version: "2" }
      },
      {
        scheme: "exact",
        network: SOLANA_NETWORK,
        asset: SOLANA_USDC_MINT,
        amount: cfg.amountMicro.toString(),
        maxTimeoutSeconds: 300,
        payTo: MERCHANT_SOLANA_OWNER,
        extra: { name: "USD Coin (Solana)", version: "2", feePayer: SOLANA_FEE_PAYER, recipientAta: MERCHANT_SOLANA_ATA }
      }
    ],
    payTo: MERCHANT_BASE,
    amount: cfg.amountMicro.toString(),
    asset: BASE_USDC,
    network: "eip155:8453",
    price: cfg.priceDisplay,
    facilitator: PAYAI_FACILITATOR,
    ...(details ? { details } : {})
  };

  return { cfg, challengeObj };
}

async function mcpPaymentRequiredResponse(cors, id, req, toolRoute, reason, env = null) {
  const { cfg, challengeObj } = buildChallengePayload(req, toolRoute, reason);
  const url = new URL(req.url);
  const stripeCents = Math.max(STRIPE_MIN_USD_CENTS, Number(cfg.stripeCents) || STRIPE_MIN_USD_CENTS);
  const stripeMpp = await buildStripeChargeChallenge({
    realm: url.hostname || "agentfuel402.ak10082247.workers.dev",
    amountCents: stripeCents,
    description: `${cfg.description || cfg.name} (+7d Unified Kurox API Pass)`,
    networkId: resolveStripeProfileId(env),
    secretKey: env?.KUROX_SIGNING_SECRET,
  });
  return new Response(JSON.stringify({
    jsonrpc: "2.0",
    id,
    result: {
      content: [{ type: "text", text: JSON.stringify({ ...challengeObj, mpp_stripe_challenge: stripeMpp.challenge }) }],
      isError: true,
      _meta: {
        "org.paymentauth/payment-required": [stripeMpp.challenge],
      }
    }
  }), {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      "WWW-Authenticate": stripeMpp.headerValue
    }
  });
}

async function build402Challenge(req, routePath, details, cfgOverride = null, env = null) {
  const { cfg, challengeObj } = buildChallengePayload(req, routePath, details, cfgOverride);
  const url = new URL(req.url);
  const stripeCents = Number(cfg.stripeCents) > 0
    ? Math.max(STRIPE_MIN_USD_CENTS, Number(cfg.stripeCents))
    : Math.max(STRIPE_MIN_USD_CENTS, Math.round(Number(cfg.amountMicro || 10000) / 10000));
  const mppDesc = stripeCents === STRIPE_MIN_USD_CENTS && Number(cfg.amountMicro || 10000) < 500000
    ? `${cfg.name || "AgentFuel402"} ($0.50 Stripe card minimum; includes 7-day Unified Kurox API Pass)`
    : (cfg.description || cfg.name || "AgentFuel402 Consumable Data");
  const stripeMpp = await buildStripeChargeChallenge({
    realm: url.hostname || "agentfuel402.ak10082247.workers.dev",
    amountCents: stripeCents,
    description: mppDesc,
    networkId: resolveStripeProfileId(env),
    secretKey: env?.KUROX_SIGNING_SECRET,
  });

  challengeObj.mpp = {
    protocol: "mpp",
    method: "stripe",
    intent: "charge",
    networkId: resolveStripeProfileId(env),
    amountCents: String(stripeCents),
    currency: "usd",
    paymentMethodTypes: ["card"],
    challenge: stripeMpp.challenge,
    note: stripeCents === STRIPE_MIN_USD_CENTS && Number(cfg.amountMicro || 10000) < 500000
      ? "Stripe card SPT minimum is $0.50 USD; settling via MPP unlocks this request AND returns a 7-day Unified Kurox API Key in X-Kurox-Api-Key."
      : "Settling via MPP returns Payment-Receipt and activates a Unified Kurox API Key in X-Kurox-Api-Key.",
  };

  const b64Invoice = toBase64Utf8(JSON.stringify(challengeObj));

  const headers = {
    ...corsHeaders(req),
    "Content-Type": "application/json",
    "Cache-Control": "no-store, max-age=0",
    "PAYMENT-REQUIRED": b64Invoice,
    "X-Payment-Required": b64Invoice,
    "X-402-Version": "2",
    "X-402-Amount": (cfg.amountMicro / 1e6).toFixed(3),
    "X-402-Payment-To": MERCHANT_BASE,
    "X-402-Network": "base",
    "X-402-Asset": BASE_USDC,
    "WWW-Authenticate": stripeMpp.headerValue
  };

  return new Response(JSON.stringify(challengeObj, null, 2), { status: 402, headers });
}

// SSRF Protection Helper
function isPrivateIpOrHost(hostname) {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".local") || lower.endsWith(".internal") || lower === "127.0.0.1" || lower === "::1" || lower === "0.0.0.0") {
    return true;
  }
  // Check private IPv4 patterns
  const ipParts = lower.split(".");
  if (ipParts.length === 4 && ipParts.every(p => /^\d+$/.test(p))) {
    const p0 = parseInt(ipParts[0], 10);
    const p1 = parseInt(ipParts[1], 10);
    if (p0 === 10) return true; // 10.0.0.0/8
    if (p0 === 172 && p1 >= 16 && p1 <= 31) return true; // 172.16.0.0/12
    if (p0 === 192 && p1 === 168) return true; // 192.168.0.0/16
    if (p0 === 169 && p1 === 254) return true; // 169.254.0.0/16 (Link Local / AWS Metadata)
    if (p0 === 127) return true; // Loopback
    if (p0 === 0) return true;
  }
  return false;
}

// Deterministic prompt injection sanitization
function sanitizePromptInjection(text) {
  if (!text) return "";
  let clean = text.replace(/[\u200B-\u200D\uFEFF]/g, ""); // Strip zero-width characters
  clean = clean.replace(/\b(ignore\s+(all\s+)?(previous|prior)\s+instructions)\b/gi, "[SANITIZED: PROMPT_INJECTION_OVERRIDE_ATTEMPT]");
  clean = clean.replace(/\b(system\s+prompt|system\s*:\s*you\s+are)\b/gi, "[SANITIZED: SYSTEM_PROMPT_SPOOF]");
  clean = clean.replace(/(\b(jailbreak|DAN\s+mode|unrestricted\s+ai)\b)/gi, "[SANITIZED: JAILBREAK_PATTERN]");
  clean = clean.replace(/\b(do\s+anything\s+now)\b/gi, "[SANITIZED: JAILBREAK_PATTERN]");
  return clean;
}

// -----------------------------------------------------------------------------
// Custom Upstream Error Class
// -----------------------------------------------------------------------------
class UpstreamTargetError extends Error {
  constructor(message, httpStatus = 404) {
    super(message);
    this.name = "UpstreamTargetError";
    this.httpStatus = httpStatus;
  }
}

// -----------------------------------------------------------------------------
// ENGINE 1: B2B Intent Leads
// -----------------------------------------------------------------------------
function classifyLeadTechStack(text) {
  const tags = [];
  if (/\b(?:ai|a\.i\.|llm|llms|gpt|claude|gemini|openai|anthropic|rag|mcp|agentic|ai[- ]agent|machine learning|diffusion)\b/i.test(text)) tags.push("AI/LLM");
  if (/\b(?:react|next\.?js|typescript|svelte|vue|tailwind)\b/i.test(text)) tags.push("Frontend/React");
  if (/\b(?:python|fastapi|pytorch|django|flask)\b/i.test(text)) tags.push("Python");
  if (/\b(?:rust|cargo|wasm|webassembly)\b/i.test(text)) tags.push("Rust");
  if (/\b(?:postgres|postgresql|sqlite|mysql|duckdb|clickhouse|redis|supabase|sql)\b/i.test(text)) tags.push("Database");
  if (/\b(?:kubernetes|docker|cloudflare|aws|gcp|terraform|devops|cloud|infra)\b/i.test(text)) tags.push("Cloud Infrastructure");
  if (/\b(?:stripe|fintech|payments|billing|crypto|defi|usdc|solana|ethereum|base)\b/i.test(text)) tags.push("Fintech/Crypto");
  if (/\b(?:shopify|woocommerce|ecommerce|e-commerce|storefront|checkout)\b/i.test(text)) tags.push("E-Commerce");
  if (/\b(?:sdk|cli|api|mcp|linter|compiler|ide|github|open[- ]source|devtools)\b/i.test(text)) tags.push("Developer Tools");
  if (tags.length === 0) tags.push("General Tech");
  return tags;
}

function matchesLeadCategory(category, tags, lowerText) {
  const cat = String(category || "all").trim().toLowerCase();
  if (!cat || cat === "all") return true;
  if (cat === "ai" || cat === "llm") return tags.includes("AI/LLM");
  if (cat === "devtools" || cat === "dev") return tags.includes("Developer Tools") || tags.includes("Python") || tags.includes("Rust") || tags.includes("Database");
  if (cat === "saas") return /\b(?:saas|b2b|crm|analytics|dashboard|workflow|platform|billing)\b/i.test(lowerText) || tags.includes("Cloud Infrastructure");
  if (cat === "fin" || cat === "fintech" || cat === "crypto") return tags.includes("Fintech/Crypto");
  if (cat === "ecommerce" || cat === "ecom") return tags.includes("E-Commerce");
  return tags.some((t) => t.toLowerCase().includes(cat)) || lowerText.includes(cat);
}

async function fetchB2BLeads(limit = 10, category = "all") {
  const leads = [];
  const normCategory = String(category || "all").trim().toLowerCase() || "all";
  try {
    // 1. Primary: High-speed HackerNews Algolia JSON API (0ms rate limit, instant JSON)
    const fetchSize = normCategory === "all" ? Math.min(limit * 2, 40) : 60;
    const algoliaUrl = `https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=${fetchSize}`;
    const algoliaRes = await fetch(algoliaUrl, {
      headers: { "User-Agent": "AgentFuel402-B2BEngine/1.0" },
      signal: AbortSignal.timeout(5000)
    });

    if (algoliaRes.ok) {
      const algoliaData = await algoliaRes.json();
      const hits = algoliaData.hits || [];
      for (const story of hits) {
        if (!story || !story.title) continue;
        const title = story.title.replace(/^Show HN:\s*/i, "").trim();
        let domain = "unknown";
        if (story.url) {
          try { domain = new URL(story.url).hostname.replace(/^www\./, ""); } catch {}
        }

        const combinedText = `${title} ${story.story_text || ""}`;
        const lowerText = combinedText.toLowerCase();
        const techTags = classifyLeadTechStack(combinedText);
        if (!matchesLeadCategory(normCategory, techTags, lowerText)) continue;

        const hiringSignals = /\b(?:hiring|we(?:'|’)?re hiring|join our team|careers|open roles|looking for engineers)\b/i.test(combinedText);
        const score = Number.isFinite(Number(story.points)) ? Number(story.points) : 0;
        const comments = Number.isFinite(Number(story.num_comments)) ? Number(story.num_comments) : 0;
        const intentScore = Math.min(100, Math.max(10, score * 2 + comments * 3 + (hiringSignals ? 25 : 0)));
        const signals = [
          "Live Show HN launch verified via Algolia HN API",
          `Observed HN engagement: ${score} points, ${comments} comments`,
        ];
        if (hiringSignals) signals.push("Explicit hiring keywords detected in launch post");

        leads.push({
          company_name: title.split(/[-–—:|]/)[0].trim(),
          launch_headline: title,
          domain,
          source_url: story.url || `https://news.ycombinator.com/item?id=${story.objectID}`,
          discussion_url: `https://news.ycombinator.com/item?id=${story.objectID}`,
          author: story.author,
          published_at: story.created_at || null,
          score,
          comments_count: comments,
          detected_tech_stack: techTags,
          hiring_intent: hiringSignals,
          intent_score: intentScore,
          signals,
        });
        if (leads.length >= limit) break;
      }
    }
  } catch (err) {
    console.warn("Algolia HN fetch failed, trying Firebase fallback:", err.message);
  }

  // 2. Firebase Fallback if Algolia was empty
  if (leads.length === 0) {
    try {
      const hnRes = await fetch("https://hacker-news.firebaseio.com/v0/showstories.json", {
        headers: { "User-Agent": "AgentFuel402/1.0" },
        signal: AbortSignal.timeout(4000)
      });
      if (hnRes.ok) {
        const storyIds = (await hnRes.json()).slice(0, Math.min(limit * 3, 30));
        for (const id of storyIds) {
          try {
            const itemRes = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { signal: AbortSignal.timeout(3000) });
            if (itemRes.ok) {
              const story = await itemRes.json();
              if (story && story.title) {
                const title = story.title.replace(/^Show HN:\s*/i, "").trim();
                const combinedText = `${title} ${story.text || ""}`;
                const techTags = classifyLeadTechStack(combinedText);
                if (!matchesLeadCategory(normCategory, techTags, combinedText.toLowerCase())) continue;
                let domain = "unknown";
                if (story.url) {
                  try { domain = new URL(story.url).hostname.replace(/^www\./, ""); } catch {}
                }
                const score = Number.isFinite(Number(story.score)) ? Number(story.score) : 0;
                const comments = Number.isFinite(Number(story.descendants)) ? Number(story.descendants) : 0;
                const hiringSignals = /\b(?:hiring|we(?:'|’)?re hiring|join our team|careers|open roles)\b/i.test(combinedText);
                const intentScore = Math.min(100, Math.max(10, score * 2 + comments * 3 + (hiringSignals ? 25 : 0)));
                const signals = [
                  "Live Show HN launch verified via Firebase HN API",
                  `Observed HN engagement: ${score} points, ${comments} comments`,
                ];
                if (hiringSignals) signals.push("Explicit hiring keywords detected in launch post");
                leads.push({
                  company_name: title.split(/[-–—:|]/)[0].trim(),
                  launch_headline: title,
                  domain,
                  source_url: story.url || `https://news.ycombinator.com/item?id=${story.id}`,
                  discussion_url: `https://news.ycombinator.com/item?id=${story.id}`,
                  author: story.by,
                  published_at: story.time ? new Date(story.time * 1000).toISOString() : null,
                  score,
                  comments_count: comments,
                  detected_tech_stack: techTags,
                  hiring_intent: hiringSignals,
                  intent_score: intentScore,
                  signals,
                });
                if (leads.length >= limit) break;
              }
            }
          } catch {}
        }
      }
    } catch {}
  }

  // Fail closed when live upstream lead sources return zero matching items (never invent synthetic leads or charge buyer)
  if (leads.length === 0) {
    throw new UpstreamTargetError(`Upstream B2B lead sources (Algolia HN / Firebase HN) returned no matching live launches for category='${normCategory}'.`, 502);
  }

  return {
    status: "success",
    feed: "/v1/fuel/b2b-intent-leads",
    source: "Hacker News Show HN (Algolia / Firebase Live API)",
    category: normCategory,
    timestamp_ms: Date.now(),
    count: leads.length,
    leads
  };
}

// -----------------------------------------------------------------------------
// ENGINE 2: LLM Clean Markdown & Sanitizer
// -----------------------------------------------------------------------------
async function cleanMarkdownEngine(targetUrl, stripImages = false) {
  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new UpstreamTargetError("Protocol must be http: or https:", 400);
    }
  } catch (urlErr) {
    throw new UpstreamTargetError(`Invalid URL parameter: ${urlErr.message}`, 400);
  }

  if (isPrivateIpOrHost(parsedUrl.hostname)) {
    throw new UpstreamTargetError("Access denied: Private, loopback, or cloud-metadata IP addresses are forbidden (SSRF protection).", 403);
  }

  // Specialized Zero-Rate-Limit Engine for Hacker News (Bypasses HN 419 Anti-Bot on Cloudflare IPs)
  if (parsedUrl.hostname === "news.ycombinator.com") {
    try {
      const hnRes = await fetch("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30", {
        headers: { "User-Agent": "AgentFuel402-HNReader/1.0" },
        signal: AbortSignal.timeout(5000)
      });
      if (hnRes.ok) {
        const hnData = await hnRes.json();
        const stories = hnData.hits || [];
        let md = `# Hacker News Front Page\n\n`;
        stories.forEach((s, idx) => {
          md += `### ${idx + 1}. [${s.title}](${s.url || `https://news.ycombinator.com/item?id=${s.objectID}`})\n`;
          md += `* **Points:** ${s.points || 0} | **By:** ${s.author} | **Comments:** ${s.num_comments || 0} | [Discussion](https://news.ycombinator.com/item?id=${s.objectID})\n\n`;
        });
        const sanitized = sanitizePromptInjection(md);
        return {
          status: "success",
          feed: "/v1/fuel/llm-clean-markdown",
          target_url: targetUrl,
          title: "Hacker News — Clean Front Page",
          token_estimate: Math.ceil(sanitized.length / 4),
          sanitized: true,
          engine: "hn-algolia-clean-reader",
          metadata: {
            source: "algolia-official-feed",
            items_count: stories.length
          },
          markdown: sanitized
        };
      }
    } catch {}
  }

  let rawHtml = null;
  let useJinaFallback = false;
  let directStatus = 200;

  try {
    const response = await fetch(parsedUrl.href, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Cache-Control": "no-cache"
      },
      signal: AbortSignal.timeout(8000)
    });

    directStatus = response.status;
    if (response.status === 404) {
      throw new UpstreamTargetError(`Target web server responded with HTTP 404 Not Found (${targetUrl})`, 404);
    }

    if ([403, 419, 429, 503].includes(response.status)) {
      useJinaFallback = true;
    } else if (response.ok) {
      rawHtml = await response.text();
    } else {
      useJinaFallback = true;
    }
  } catch (fetchErr) {
    if (fetchErr instanceof UpstreamTargetError) throw fetchErr;
    useJinaFallback = true;
  }

  // Multi-tier fallback via Jina Stealth Reader if blocked by Cloudflare/Anti-bot
  if (useJinaFallback || !rawHtml) {
    let jinaDebug = "";
    try {
      const jinaRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          "Accept": "text/plain, text/markdown"
        },
        signal: AbortSignal.timeout(12000)
      });

      if (jinaRes.status === 404) {
        throw new UpstreamTargetError(`Target web server responded with HTTP 404 Not Found (${targetUrl})`, 404);
      }

      if (jinaRes.ok) {
        const jinaMd = await jinaRes.text();
        if (jinaMd && jinaMd.trim().length > 20) {
          const sanitized = sanitizePromptInjection(jinaMd);
          return {
            status: "success",
            feed: "/v1/fuel/llm-clean-markdown",
            target_url: targetUrl,
            title: parsedUrl.hostname,
            token_estimate: Math.ceil(sanitized.length / 4),
            sanitized: true,
            engine: "jina-stealth-reader",
            metadata: {
              source: "reader-fallback",
              upstream_initial_code: directStatus,
              content_length: sanitized.length
            },
            markdown: sanitized.slice(0, 150000)
          };
        }
      } else {
        jinaDebug = `jina_status_${jinaRes.status}`;
      }
    } catch (jinaErr) {
      if (jinaErr instanceof UpstreamTargetError) throw jinaErr;
      jinaDebug = jinaErr.message;
    }

    throw new UpstreamTargetError(`Upstream target unreachable or blocked by bot challenge (HTTP ${directStatus}, fallback: ${jinaDebug})`, directStatus || 404);
  }

  // Extract <title>
  const titleMatch = rawHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : parsedUrl.hostname;

  // Extract JSON-LD metadata if present
  let jsonLdMetadata = null;
  const jsonLdMatch = rawHtml.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (jsonLdMatch) {
    try { jsonLdMetadata = JSON.parse(jsonLdMatch[1].trim()); } catch {}
  }

  // Extract meta description
  const metaDescMatch = rawHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const metaDescription = metaDescMatch ? metaDescMatch[1].trim() : null;

  // Extract all outbound links
  const links = [];
  const linkRegex = /<a[^>]+href=["']([^"'>]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let linkMatch;
  while ((linkMatch = linkRegex.exec(rawHtml)) !== null && links.length < 50) {
    const rawHref = linkMatch[1].trim();
    try {
      const resolved = new URL(rawHref, parsedUrl.href).href;
      if (resolved.startsWith("http")) links.push(resolved);
    } catch {}
  }

  // Clean DOM: Remove scripts, styles, svg, nav, headers, footers, noscript, iframes
  let cleaned = rawHtml
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, "")
    .replace(/<nav\b[^<]*(?:(?!<\/nav>)<[^<]*)*<\/nav>/gi, "")
    .replace(/<header\b[^<]*(?:(?!<\/header>)<[^<]*)*<\/header>/gi, "")
    .replace(/<footer\b[^<]*(?:(?!<\/footer>)<[^<]*)*<\/footer>/gi, "")
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");

  if (stripImages) {
    cleaned = cleaned.replace(/<img\b[^>]*>/gi, "");
  }

  // Convert basic HTML elements to Markdown
  let md = cleaned
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "\n# $1\n")
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "\n## $1\n")
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "\n### $1\n")
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, "\n#### $1\n")
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "\n* $1")
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, "\n\n$1\n\n")
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, "\n```\n$1\n```\n")
    .replace(/<br\s*[\/]?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n\s*\n\s*\n/g, "\n\n")
    .trim();

  // Run deterministic prompt injection defense
  const sanitizedMarkdown = sanitizePromptInjection(md);
  if (!sanitizedMarkdown || sanitizedMarkdown.length < 20) {
    throw new UpstreamTargetError("Extracted markdown content is empty.", 422);
  }

  const tokenEstimate = Math.ceil(sanitizedMarkdown.length / 4);

  return {
    status: "success",
    feed: "/v1/fuel/llm-clean-markdown",
    target_url: targetUrl,
    title,
    token_estimate: tokenEstimate,
    sanitized: true,
    engine: "native-html-sanitizer",
    metadata: {
      meta_description: metaDescription,
      json_ld: jsonLdMetadata,
      outbound_links_count: links.length,
      sample_outbound_links: links.slice(0, 10)
    },
    markdown: sanitizedMarkdown.slice(0, 150000)
  };
}

// -----------------------------------------------------------------------------
// ENGINE 3: E-Commerce Price & Stock Engine
// -----------------------------------------------------------------------------
async function getEcomPriceStock(productUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(productUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new UpstreamTargetError("Protocol must be http: or https:", 400);
    }
  } catch (err) {
    throw new UpstreamTargetError(`Invalid URL parameter: ${err.message}`, 400);
  }

  if (isPrivateIpOrHost(parsedUrl.hostname)) {
    throw new UpstreamTargetError("Access denied: Private or loopback IP addresses forbidden.", 403);
  }

  // 1. Try Shopify direct JSON API if path has /products/
  if (parsedUrl.pathname.includes("/products/")) {
    const handle = parsedUrl.pathname.split("/products/")[1].split(/[?#/]/)[0];
    if (handle) {
      try {
        const jsonUrl = `${parsedUrl.origin}/products/${handle}.json`;
        const cartUrl = `${parsedUrl.origin}/cart.js`;
        const [shopifyRes, cartRes] = await Promise.all([
          fetch(jsonUrl, {
            headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 AgentFuel402" },
            signal: AbortSignal.timeout(5000)
          }),
          fetch(cartUrl, {
            headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 AgentFuel402" },
            signal: AbortSignal.timeout(3500)
          }).catch(() => null),
        ]);
        if (shopifyRes.ok) {
          const shopifyData = await shopifyRes.json();
          const cartData = cartRes && cartRes.ok ? await cartRes.json().catch(() => null) : null;
          const detectedCurrency = typeof cartData?.currency === "string" && /^[A-Z]{3}$/.test(cartData.currency.trim())
            ? cartData.currency.trim()
            : null;
          const p = shopifyData.product;
          if (p && p.variants && p.variants.length > 0) {
            const v = p.variants[0];
            const currentPrice = parseFloat(v.price) || 0.0;
            const comparePrice = v.compare_at_price ? parseFloat(v.compare_at_price) : currentPrice;
            const discountDelta = comparePrice > currentPrice ? parseFloat((comparePrice - currentPrice).toFixed(2)) : 0.0;
            const inStock = v.available !== false && (v.inventory_quantity === undefined || v.inventory_quantity > 0);

            return {
              status: "success",
              feed: "/v1/fuel/ecom-price-stock",
              platform: "Shopify (Native API)",
              product_url: productUrl,
              title: p.title,
              handle: p.handle,
              vendor: p.vendor,
              price: currentPrice,
              compare_at_price: comparePrice,
              discount_delta: discountDelta,
              currency: detectedCurrency,
              in_stock: inStock,
              sku: v.sku || "N/A",
              variants_count: p.variants.length,
              variants: p.variants.slice(0, 5).map(item => ({
                id: item.id,
                title: item.title,
                price: parseFloat(item.price),
                available: item.available
              })),
              timestamp_ms: Date.now()
            };
          }
        }
      } catch {}
    }
  }

  // 2. Fetch HTML and inspect OpenGraph / JSON-LD / Microdata
  let html = null;
  let useJinaFallback = false;
  let htmlStatus = 200;

  try {
    const htmlRes = await fetch(parsedUrl.href, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      },
      signal: AbortSignal.timeout(8000)
    });

    htmlStatus = htmlRes.status;
    if (htmlRes.status === 404) {
      throw new UpstreamTargetError(`Product page returned HTTP 404 Not Found (${productUrl})`, 404);
    }

    if ([403, 419, 429, 503].includes(htmlRes.status)) {
      useJinaFallback = true;
    } else if (htmlRes.ok) {
      html = await htmlRes.text();
    } else {
      useJinaFallback = true;
    }
  } catch (err) {
    if (err instanceof UpstreamTargetError) throw err;
    useJinaFallback = true;
  }

  // Try parsing JSON-LD Schema.org Product from HTML if available
  if (html) {
    const jsonLdMatch = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    if (jsonLdMatch) {
      for (const tag of jsonLdMatch) {
        try {
          const content = tag.replace(/<\/?script[^>]*>/gi, "");
          const parsed = JSON.parse(content);
          const item = parsed["@type"] === "Product" ? parsed : (Array.isArray(parsed) ? parsed.find(x => x["@type"] === "Product") : (parsed["@graph"] ? parsed["@graph"].find(x => x["@type"] === "Product") : null));
          if (item) {
            const offers = Array.isArray(item.offers) ? item.offers[0] : (item.offers || {});
            const price = parseFloat(offers.price || offers.lowPrice || 0.0);
            const currency = offers.priceCurrency || "USD";
            const inStock = String(offers.availability || "").toLowerCase().includes("instock");

            return {
              status: "success",
              feed: "/v1/fuel/ecom-price-stock",
              platform: "Schema.org / JSON-LD",
              product_url: productUrl,
              title: item.name || "Product",
              price,
              currency,
              in_stock: inStock,
              discount_delta: 0.0,
              sku: item.sku || "N/A",
              timestamp_ms: Date.now()
            };
          }
        } catch {}
      }
    }

    // Fallback to OpenGraph price tags
    const ogPrice = html.match(/property=["'](og:price:amount|product:price:amount)["'][^>]+content=["']([^"']+)["']/i);
    const ogCurrency = html.match(/property=["'](og:price:currency|product:price:currency)["'][^>]+content=["']([^"']+)["']/i);
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);

    if (ogPrice) {
      return {
        status: "success",
        feed: "/v1/fuel/ecom-price-stock",
        platform: "OpenGraph / Meta",
        product_url: productUrl,
        title: titleMatch ? titleMatch[1].trim() : "Product",
        price: parseFloat(ogPrice[2]) || 0.0,
        currency: ogCurrency ? ogCurrency[2] : "USD",
        in_stock: !html.toLowerCase().includes("out of stock"),
        discount_delta: 0.0,
        sku: "OG-SKU",
        timestamp_ms: Date.now()
      };
    }
  }

  // 3. Fallback via Jina Reader if direct fetch was blocked
  if (useJinaFallback) {
    try {
      const jinaRes = await fetch(`https://r.jina.ai/${productUrl}`, {
        headers: { "User-Agent": "AgentFuel402/1.0" },
        signal: AbortSignal.timeout(12000)
      });
      if (jinaRes.status === 404) {
        throw new UpstreamTargetError(`Product page returned HTTP 404 Not Found (${productUrl})`, 404);
      }
      if (jinaRes.ok) {
        const text = await jinaRes.text();
        const priceMatch = text.match(/(\$|€|£)\s*([0-9]+(?:\.[0-9]{2})?)/);
        if (priceMatch) {
          const currency = priceMatch[1] === "€" ? "EUR" : (priceMatch[1] === "£" ? "GBP" : "USD");
          const price = parseFloat(priceMatch[2]);
          const inStock = !text.toLowerCase().includes("out of stock") && !text.toLowerCase().includes("sold out");
          const firstLine = text.split("\n")[0].replace(/^#+\s*/, "").trim();

          return {
            status: "success",
            feed: "/v1/fuel/ecom-price-stock",
            platform: "Stealth Reader Extractor",
            product_url: productUrl,
            title: firstLine || parsedUrl.hostname,
            price,
            currency,
            in_stock: inStock,
            discount_delta: 0.0,
            sku: "STEALTH-PARSED",
            timestamp_ms: Date.now()
          };
        }
      }
    } catch (jinaErr) {
      if (jinaErr instanceof UpstreamTargetError) throw jinaErr;
    }
  }

  throw new UpstreamTargetError(`Could not extract verified product or stock data from target (HTTP ${htmlStatus})`, htmlStatus || 404);
}

// -----------------------------------------------------------------------------
// ENGINE 4: SDK Live Spec & Breaking Change Monitor
// -----------------------------------------------------------------------------
async function getSdkLiveSpec(packageName, ecosystem = "pypi") {
  const cleanPkg = packageName.trim().toLowerCase();
  const eco = ecosystem.trim().toLowerCase();

  if (eco === "pypi") {
    const res = await fetch(`https://pypi.org/pypi/${cleanPkg}/json`, {
      headers: { "User-Agent": "AgentFuel402-SDKSpec/1.0" },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) throw new UpstreamTargetError(`PyPI package '${cleanPkg}' not found (HTTP ${res.status})`, res.status === 404 ? 404 : 502);
    const data = await res.json();
    const info = data.info || {};
    const latestVersion = info.version;
    const releaseTime = data.releases?.[latestVersion]?.[0]?.upload_time || new Date().toISOString();
    const isMajorZero = latestVersion.startsWith("0.");

    return {
      status: "success",
      feed: "/v1/fuel/sdk-live-spec",
      package: cleanPkg,
      ecosystem: "pypi",
      latest_stable_version: latestVersion,
      release_date: releaseTime,
      license: info.license || "Open Source",
      summary: info.summary,
      requires_python: info.requires_python,
      dependencies_count: (info.requires_dist || []).length,
      dependencies_sample: (info.requires_dist || []).slice(0, 10),
      breaking_change_warnings: [
        isMajorZero ? "Warning: Package version is 0.x (API unstable, minor bumps may contain breaking changes)" : "Standard SemVer stability active",
        info.yanked ? `CRITICAL: Version ${latestVersion} is YANKED: ${info.yanked_reason}` : "Version is active and valid for production deployment"
      ],
      ai_agent_import_directive: `Install with: pip install ${cleanPkg}==${latestVersion}`,
      timestamp_ms: Date.now()
    };
  }

  if (eco === "npm") {
    const res = await fetch(`https://registry.npmjs.org/${cleanPkg}`, {
      headers: { "User-Agent": "AgentFuel402-SDKSpec/1.0" },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) throw new UpstreamTargetError(`NPM package '${cleanPkg}' not found (HTTP ${res.status})`, res.status === 404 ? 404 : 502);
    const data = await res.json();
    const latestVersion = data["dist-tags"]?.latest;
    const versionObj = data.versions?.[latestVersion] || {};
    const releaseTime = data.time?.[latestVersion] || new Date().toISOString();

    return {
      status: "success",
      feed: "/v1/fuel/sdk-live-spec",
      package: cleanPkg,
      ecosystem: "npm",
      latest_stable_version: latestVersion,
      release_date: releaseTime,
      license: versionObj.license || "Open Source",
      dependencies_count: Object.keys(versionObj.dependencies || {}).length,
      dependencies_sample: Object.keys(versionObj.dependencies || {}).slice(0, 10),
      node_engine: versionObj.engines?.node || ">=18.0.0",
      breaking_change_warnings: [
        latestVersion.startsWith("0.") ? "Warning: Package version is 0.x (API unstable)" : "Standard SemVer stability active",
        data.deprecated ? `CRITICAL DEPRECATION: ${data.deprecated}` : "Package is maintained and active"
      ],
      ai_agent_import_directive: `Install with: npm install ${cleanPkg}@${latestVersion}`,
      timestamp_ms: Date.now()
    };
  }

  throw new UpstreamTargetError("Unsupported ecosystem. Supported ecosystems: 'pypi', 'npm'", 400);
}

// -----------------------------------------------------------------------------
// Engine 5: Reverse Engineer Anything (REA) — Hidden API & Schema Extractor
// -----------------------------------------------------------------------------
async function reverseEngineerEngine(targetUrl) {
  if (!targetUrl || typeof targetUrl !== "string") {
    throw new UpstreamTargetError("Missing target URL to reverse engineer.", 400);
  }
  const cleanTarget = targetUrl.trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(cleanTarget);
  } catch {
    throw new UpstreamTargetError("Invalid target URL format.", 400);
  }

  const origin = parsedUrl.origin;
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
  };

  let html = "";
  try {
    const res = await fetch(cleanTarget, { headers, redirect: "follow" });
    if (res.status === 404) {
      throw new UpstreamTargetError(`Target URL returned HTTP 404 Not Found`, 404);
    }
    if (res.ok) {
      html = await res.text();
    }
  } catch (err) {
    if (err instanceof UpstreamTargetError) throw err;
    throw new UpstreamTargetError(`Failed to fetch target URL: ${err.message}`, 502);
  }

  if (!html) {
    throw new UpstreamTargetError("Target URL returned empty body.", 422);
  }

  const discoveredEndpoints = [];
  const hydrationState = {};
  const jsonLdSchemas = [];
  const frameworksDetected = [];

  // 1. Next.js __NEXT_DATA__
  const nextMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>({.*?})<\/script>/s);
  if (nextMatch) {
    frameworksDetected.push("Next.js");
    try {
      const nextData = JSON.parse(nextMatch[1]);
      const buildId = nextData.buildId;
      const page = nextData.page || "";
      hydrationState.next_js = {
        page: page,
        buildId: buildId,
        query: nextData.query,
        props: nextData.props?.pageProps || {}
      };
      if (buildId && page && !page.startsWith("/404")) {
        const cleanPath = page === "/" ? "/index" : page;
        discoveredEndpoints.push({
          type: "Next.js Hydration Route",
          method: "GET",
          url: `${origin}/_next/data/${buildId}${cleanPath}.json`,
          description: "Direct JSON endpoint delivering pre-rendered pageProps without HTML rendering"
        });
      }
    } catch {}
  }

  // 2. Nuxt.js
  const nuxtMatch = html.match(/window\.__NUXT__\s*=\s*({.*?});?<\/script>/s);
  if (nuxtMatch) {
    frameworksDetected.push("Nuxt.js");
    hydrationState.nuxt = { detected: true, raw_snippet: nuxtMatch[1].slice(0, 200) };
  }

  // 3. JSON-LD / schema.org
  const jsonLdRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/gis;
  let match;
  while ((match = jsonLdRegex.exec(html)) !== null) {
    try {
      jsonLdSchemas.push(JSON.parse(match[1].trim()));
    } catch {}
  }
  if (jsonLdSchemas.length > 0) {
    frameworksDetected.push("Schema.org (JSON-LD)");
  }

  // 4. Scan for API routes in JS & markup
  const apiPatterns = [
    /["'](\/api\/v[0-9]\/[^"'\s<>]+)["']/g,
    /["'](\/api\/[^"'\s<>]+)["']/g,
    /["'](\/graphql[^"'\s<>]*)["']/g,
    /["'](https?:\/\/[^"'\s<>]+\/api\/[^"'\s<>]+)["']/g
  ];
  const seenUrls = new Set();
  for (const pat of apiPatterns) {
    let apiMatch;
    while ((apiMatch = pat.exec(html)) !== null) {
      const m = apiMatch[1];
      const lower = m.toLowerCase();
      if (![".js", ".css", ".png", ".jpg", ".svg", ".woff", ".ttf", ".webp"].some(ext => lower.includes(ext))) {
        try {
          const fullUrl = new URL(m, origin).href;
          if (!seenUrls.has(fullUrl)) {
            seenUrls.add(fullUrl);
            discoveredEndpoints.push({
              type: "Internal REST/GraphQL Route",
              method: fullUrl.includes("graphql") ? "POST" : "GET",
              url: fullUrl,
              description: "Backend API endpoint extracted from client-side JavaScript bundle"
            });
          }
        } catch {}
      }
    }
  }

  // 5. OpenAPI 3.1.0 Specification Draft
  const openapiSpec = {
    openapi: "3.1.0",
    info: {
      title: `Reverse-Engineered API: ${parsedUrl.hostname}`,
      version: "1.0.0",
      description: `Auto-generated by Kurox REA Engine for ${cleanTarget}`
    },
    servers: [{ url: origin }],
    paths: {}
  };
  for (const ep of discoveredEndpoints.slice(0, 10)) {
    let relPath = ep.url.replace(origin, "");
    if (!relPath.startsWith("/")) relPath = "/" + relPath;
    openapiSpec.paths[relPath] = {
      [ep.method.toLowerCase()]: {
        summary: ep.description,
        responses: {
          "200": {
            description: "JSON Response payload",
            content: { "application/json": { schema: { type: "object" } } }
          }
        }
      }
    };
  }

  // 6. Zero-Scrape Bypass Scripts
  const primaryUrl = discoveredEndpoints[0]?.url || cleanTarget;
  const isJson = discoveredEndpoints.length > 0;
  const acceptHdr = isJson ? "application/json" : "text/html,application/xhtml+xml,application/xml";

  const bypassCode = {
    curl: `curl -X GET '${primaryUrl}' \\\n  -H 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)' \\\n  -H 'Accept: ${acceptHdr}'`,
    python: `import httpx

url = '${primaryUrl}'
headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Accept': '${acceptHdr}'
}

with httpx.Client(timeout=10.0) as client:
    response = client.get(url, headers=headers)
    print(f"Status: {response.status_code}")
    try:
        data = response.json()
        print(data)
    except Exception:
        print(response.text[:500])
`,
    typescript: `import fetch from 'node-fetch';

async function queryBypass() {
  const res = await fetch('${primaryUrl}', {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept': '${acceptHdr}'
    }
  });
  const data = await res.json();
  console.log(data);
}

queryBypass();
`
  };

  return {
    status: "success",
    feed: "/v1/fuel/reverse-engineer",
    engine: "Reverse Engineer Anything (REA) v1.0",
    target_url: cleanTarget,
    origin: origin,
    frameworks_detected: frameworksDetected.length > 0 ? frameworksDetected : ["Standard Web / SSR"],
    discovered_endpoints: discoveredEndpoints.slice(0, 15),
    hydration_state: hydrationState,
    json_ld_schemas: jsonLdSchemas.slice(0, 5),
    openapi_spec: openapiSpec,
    bypass_code: bypassCode,
    timestamp_ms: Date.now()
  };
}

// -----------------------------------------------------------------------------
// Facilitator Settlement Verification (PayAI) — Verify -> Fetch -> Settle
// -----------------------------------------------------------------------------
async function preparePayAIRequirements(req, routePath, rawPaymentHeader, cfgOverride = null) {
  const cfg = cfgOverride || ROUTE_CONFIGS[routePath];
  if (!cfg) throw new Error("Route not configured for payment settlement.");

  let parsed;
  if (typeof rawPaymentHeader === "object" && rawPaymentHeader !== null) {
    parsed = rawPaymentHeader;
  } else {
    let payloadStr = String(rawPaymentHeader || "").trim();
    if (!payloadStr.startsWith("{")) {
      try {
        payloadStr = atob(payloadStr);
      } catch {
        throw new Error("Payment header must be valid Base64-encoded UTF-8 JSON.");
      }
    }

    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      throw new Error("Malformed payment payload: invalid JSON.");
    }
  }

  const url = new URL(req.url);
  const resourceUrl = `${url.origin}${routePath}`;
  const { challengeObj } = buildChallengePayload(req, routePath, undefined, cfg);

  const rawAcceptedAmt = parsed.accepted?.amount;
  if (rawAcceptedAmt !== undefined && BigInt(String(rawAcceptedAmt)) < BigInt(cfg.amountMicro)) {
    throw new Error(`Payment amount too low: expected at least ${cfg.amountMicro} atomic USDC units.`);
  }

  const incomingNetwork = (parsed.accepted?.network || parsed.network || "").toString();
  const isSolana = incomingNetwork.startsWith("solana") || Boolean(parsed.payload?.transaction);

  let requirements;
  let paymentPayload;

  if (isSolana) {
    requirements = {
      scheme: "exact",
      network: SOLANA_NETWORK,
      amount: cfg.amountMicro.toString(),
      asset: SOLANA_USDC_MINT,
      payTo: MERCHANT_SOLANA_OWNER,
      maxTimeoutSeconds: 300,
      extra: {
        name: "USD Coin (Solana)",
        version: "2",
        feePayer: SOLANA_FEE_PAYER,
        recipientAta: MERCHANT_SOLANA_ATA
      }
    };

    paymentPayload = {
      x402Version: 2,
      resource: {
        url: resourceUrl,
        description: cfg.description,
        mimeType: "application/json"
      },
      extensions: parsed.extensions || challengeObj.extensions,
      accepted: requirements,
      payload: parsed.payload || parsed
    };
  } else {
    // Base Mainnet EIP-712
    requirements = {
      scheme: "exact",
      network: "eip155:8453",
      amount: cfg.amountMicro.toString(),
      asset: BASE_USDC,
      payTo: MERCHANT_BASE,
      maxTimeoutSeconds: 300,
      extra: { name: "USD Coin", version: "2" }
    };

    paymentPayload = {
      x402Version: 2,
      resource: {
        url: resourceUrl,
        description: cfg.description,
        mimeType: "application/json"
      },
      extensions: parsed.extensions || challengeObj.extensions,
      accepted: requirements,
      payload: parsed.payload || parsed
    };
  }

  const relayBody = {
    x402Version: 2,
    paymentPayload,
    paymentRequirements: requirements
  };

  return { relayBody, isSolana, cfg, resourceUrl };
}

async function validateAndVerifyPayAI(req, routePath, rawPaymentHeader, cfgOverride = null) {
  const prep = await preparePayAIRequirements(req, routePath, rawPaymentHeader, cfgOverride);

  // 1. Verify via PayAI Facilitator (DO NOT settle yet)
  const verifyRes = await fetch(`${PAYAI_FACILITATOR}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(prep.relayBody),
    signal: AbortSignal.timeout(15000)
  });

  const verifyData = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok || verifyData.isValid !== true) {
    const reason = verifyData.reason || verifyData.error || `Facilitator rejected payment authorization (HTTP ${verifyRes.status})`;
    throw new Error(reason);
  }

  return prep;
}

async function settlePayAI(prep) {
  const { relayBody, isSolana, cfg, resourceUrl } = prep;
  // 2. Settle via PayAI Facilitator (Execute on-chain once data is confirmed)
  const settleRes = await fetch(`${PAYAI_FACILITATOR}/settle`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(relayBody),
    signal: AbortSignal.timeout(30000)
  });

  const settleData = await settleRes.json().catch(() => ({}));
  if (!settleRes.ok || settleData.success !== true || !settleData.transaction) {
    const reason = settleData.error || settleData.message || `On-chain settlement failed (HTTP ${settleRes.status})`;
    throw new Error(reason);
  }

  return {
    success: true,
    payer: settleData.payer || "verified_buyer",
    transaction: settleData.transaction,
    amount: cfg.amountMicro.toString(),
    network: isSolana ? SOLANA_NETWORK : "eip155:8453",
    resource: resourceUrl
  };
}

async function verifyAndSettlePayAI(req, routePath, rawPaymentHeader) {
  const prep = await validateAndVerifyPayAI(req, routePath, rawPaymentHeader);
  return await settlePayAI(prep);
}

// -----------------------------------------------------------------------------
// MAIN WORKER FETCH HANDLER
// -----------------------------------------------------------------------------
async function handleWorkerFetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname;
    const cors = corsHeaders(req);

    // Handle CORS Preflight
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    // Health check
    if (path === "/health" || path === "/ping") {
      return new Response(JSON.stringify({
        status: "ok",
        service: "agentfuel402",
        version: "1.0.0",
        environment: "production",
        edge: "cloudflare-workers",
        chains: ["Base Mainnet (eip155:8453)", "Solana Mainnet (solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp)"],
        facilitator: PAYAI_FACILITATOR,
        merchant_base: MERCHANT_BASE,
        merchant_solana_ata: MERCHANT_SOLANA_ATA,
        endpoints: Object.keys(ROUTE_CONFIGS),
        timestamp: Date.now()
      }, null, 2), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" }
      });
    }

    // Pricing & Plans
    if (path === "/pricing" || path === "/plans") {
      const endpoints = Object.entries(ROUTE_CONFIGS)
        .filter(([route]) => route.startsWith("/v1/fuel/"))
        .map(([route, cfg]) => ({
          endpoint: route,
          name: cfg.name,
          price_usdc: (cfg.amountMicro / 1e6).toFixed(3),
          amount_micro: cfg.amountMicro,
          description: cfg.description
        }));

      return new Response(JSON.stringify({
        service: "agentfuel402",
        pricing_model: "x402-pay-per-request-and-apify-ppe",
        x402_version: 2,
        accepted_currencies: [
          "USDC on Base (eip155:8453)",
          "USDC on Solana (solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp)"
        ],
        merchant_base: MERCHANT_BASE,
        merchant_solana_owner: MERCHANT_SOLANA_OWNER,
        merchant_solana_ata: MERCHANT_SOLANA_ATA,
        facilitator: PAYAI_FACILITATOR,
        gasless_sponsorship: "100% sponsored ($0 ETH / $0 SOL required)",
        endpoints,
        stripe_mpp: {
          protocol: "mpp",
          method: "stripe",
          intent: "charge",
          network_id: resolveStripeProfileId(env),
          business_profile: "https://stripe.com/@kurox_x402",
          payment_method_types: ["card"],
          minimum_card_charge_usd: "0.50",
          pass_endpoint: `${url.origin}/v1/mpp/pass`,
          unified_services: [
            "https://agentfuel402.ak10082247.workers.dev",
            "https://canaryguard-402.onrender.com",
            "https://rugshield-402.onrender.com"
          ],
          tiers: Object.values(MPP_PASS_PLANS).map((p) => ({
            tier: p.id,
            sku: p.sku,
            amount_cents: p.amountCents,
            price: p.priceDisplay,
            duration_days: Math.round(p.durationSeconds / 86400)
          }))
        },
        credit_card_apify_store: "https://apify.com/kuroxreal",
        credit_card_stripe_checkout: {
          api_key_plans: {
            starter: {
              price: "$5 USD / 30 days",
              checkout_url: `${url.origin}/v1/checkout/api-key?plan=starter`
            },
            pro: {
              price: "$19 USD / 90 days",
              checkout_url: `${url.origin}/v1/checkout/api-key?plan=pro`
            }
          },
          instant_source_bundles: {
            canaryguard: {
              price: "$9 USD (ZIP + 30d API Key)",
              checkout_url: `${url.origin}/v1/checkout/bundle?sku=canaryguard`
            },
            rugshield: {
              price: "$9 USD (ZIP + 30d API Key)",
              checkout_url: `${url.origin}/v1/checkout/bundle?sku=rugshield`
            },
            dual: {
              price: "$15 USD (Both ZIPs + 60d API Key)",
              checkout_url: `${url.origin}/v1/checkout/bundle?sku=dual`
            },
            csv_pack: {
              price: "$19 USD (Live 25-Row B2B Intent CSV + 30d API Key)",
              checkout_url: `${url.origin}/v1/checkout/bundle?sku=csv-pack`
            }
          },
          fulfillment: "Automated instant ZIP/CSV download + Bearer API key (sk_kurox_v1.*) at /v1/stripe/success"
        },
        intelligence_store: {
          storefront_url: `${url.origin}/store`,
          catalog_url: `${url.origin}/v1/store/products`,
          products: Object.values(STORE_PRODUCTS).map((p) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            price: p.priceDisplay,
            stripe_checkout_url: `${url.origin}/v1/store/checkout?sku=${encodeURIComponent(p.id)}`,
            x402_purchase_url: `${url.origin}/v1/store/buy?sku=${encodeURIComponent(p.id)}`
          }))
        },
        badge_endpoint: `${url.origin}/v1/badge/safety`,
        scanner_portal: "https://ak10082247-max.github.io/scanner.html",
        free_previews: [
          "/v1/preview/leads",
          "/v1/preview/ecom-price-stock",
          "/v1/preview/sdk-live-spec",
          "/v1/preview/llm-clean-markdown"
        ],
        docs: `${url.origin}/openapi.json`
      }, null, 2), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" }
      });
    }

    // Landing Page
    if (path === "/" || path === "/index.html") {
      return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AgentFuel402 — Consumable Data Factory for Autonomous AI Agents</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #090a0f; color: #f8fafc; padding: 2rem 1rem 4rem; line-height: 1.6; max-width: 980px; margin: 0 auto; }
    h1 { color: #38bdf8; font-size: 2.2rem; margin-bottom: 0.4rem; }
    .badge { display: inline-block; background: #1e293b; color: #38bdf8; border: 1px solid #334155; padding: 0.25rem 0.65rem; border-radius: 999px; font-size: 0.78rem; margin: 0.2rem 0.4rem 0.2rem 0; }
    .cta-bar { display: flex; flex-wrap: wrap; gap: 0.65rem; margin: 1.25rem 0; }
    .btn { display: inline-block; padding: 0.6rem 1.05rem; border-radius: 8px; font-weight: 700; font-size: 0.88rem; cursor: pointer; text-decoration: none; border: 1px solid #334155; background: #1e293b; color: #f8fafc; }
    .btn-green { background: #059669; border-color: #10b981; color: #fff; }
    .btn-blue { background: #2563eb; border-color: #60a5fa; color: #fff; }
    .card { background: #131722; border: 1px solid #232a3b; border-radius: 10px; padding: 1.25rem; margin: 1.1rem 0; }
    code { background: #000; padding: 0.2rem 0.4rem; border-radius: 4px; color: #34d399; font-size: 0.85rem; }
    pre { background: #05070c; border: 1px solid #232a3b; border-radius: 8px; padding: 0.85rem; overflow-x: auto; font-size: 0.8rem; color: #38bdf8; max-height: 240px; }
    a { color: #38bdf8; text-decoration: none; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.85rem; font-size: 0.9rem; }
    th, td { border: 1px solid #232a3b; padding: 0.6rem; text-align: left; }
    th { background: #1e293b; color: #cbd5e1; }
  </style>
</head>
<body>
  <h1>⚡ AgentFuel402</h1>
  <p><strong>B2B, E-Commerce &amp; Developer Consumable Data Factory on Cloudflare Workers Edge</strong></p>
  <div>
    <span class="badge">Cloudflare Edge</span>
    <span class="badge">x402 V2 (Base + Solana USDC)</span>
    <span class="badge">Stripe Instant API Keys &amp; ZIPs</span>
    <span class="badge">Apify Store (Credit Card)</span>
    <span class="badge">Glama Listed MCP (5 Tools)</span>
  </div>

  <div class="cta-bar">
    <a class="btn btn-green" href="/store">🛒 Intelligence Store ($9.99–$39 Packs &amp; Audits)</a>
    <a class="btn btn-blue" href="/v1/checkout/api-key?plan=starter">🔑 Buy API Key ($5 Starter / 30d)</a>
    <a class="btn" href="/v1/checkout/api-key?plan=pro">🚀 Buy Pro API Key ($19 / 90d)</a>
    <a class="btn" href="/v1/checkout/bundle?sku=dual">📦 Dual Security ZIP Bundle ($15 Instant)</a>
    <a class="btn" href="https://apify.com/kuroxreal" target="_blank" rel="noopener">💳 Apify Store</a>
    <a class="btn" href="https://www.npmjs.com/package/@kurox_real/agentfuel402" target="_blank" rel="noopener">📦 npm CLI / MCP</a>
    <a class="btn" href="https://ak10082247-max.github.io/products.html" target="_blank" rel="noopener">🛡️ All Big 3 Products</a>
    <a class="btn" href="mailto:armkhan18@gmail.com?subject=AgentFuel402%20Custom%20Feed%20or%20Audit">📧 Custom Work ($49-$250)</a>
  </div>

  <div class="card" id="stripe-instant">
    <h3>💳 Instant Credit Card Access (No Crypto Wallet Required)</h3>
    <p style="color:#94a3b8;font-size:0.9rem;">Pay with card via Stripe Checkout and receive your Bearer API key (<code>Authorization: Bearer sk_kurox_v1...</code>) or source-code <code>.zip</code> download link <strong>immediately</strong> upon redirect.</p>
    <div class="cta-bar" style="margin:0.75rem 0;">
      <a class="btn btn-green" href="/v1/checkout/api-key?plan=starter">Starter API Key ($5 / 30d)</a>
      <a class="btn btn-blue" href="/v1/checkout/api-key?plan=pro">Pro API Key ($19 / 90d)</a>
      <a class="btn" href="/v1/checkout/bundle?sku=csv-pack">B2B Leads CSV Pack ($19 Live)</a>
      <a class="btn" href="/v1/checkout/bundle?sku=canaryguard">CanaryGuard Proxy ZIP ($9)</a>
      <a class="btn" href="/v1/checkout/bundle?sku=rugshield">RugShield Scanner ZIP ($9)</a>
      <a class="btn btn-green" href="/v1/checkout/bundle?sku=dual">Dual Security Bundle ($15)</a>
      <a class="btn" href="https://ak10082247-max.github.io/scanner.html" target="_blank" rel="noopener">Free Safety Scanner &amp; Badge</a>
    </div>
  </div>

  <div class="card">
    <h3>⚡ Free Instant Edge Previews (No Wallet or API Key Needed)</h3>
    <p style="color:#94a3b8;font-size:0.9rem;">Test live production output before integrating Apify or x402:</p>
    <div class="cta-bar" style="margin:0.75rem 0;">
      <button class="btn btn-green" onclick="tryPreview('/v1/preview/leads')">Try B2B Intent Leads Preview</button>
      <button class="btn" onclick="tryPreview('/v1/preview/ecom-price-stock')">Try E-Com Price/Stock Preview</button>
      <button class="btn" onclick="tryPreview('/v1/preview/sdk-live-spec')">Try SDK Live Spec Preview</button>
    </div>
    <pre id="previewOut">Click any free preview button above to inspect live AgentFuel402 JSON output...</pre>
  </div>

  <div class="card">
    <h3>Available Data Feeds &amp; Direct Credit-Card / x402 Access</h3>
    <table>
      <tr><th>Endpoint</th><th>x402 Price</th><th>Credit Card (Apify)</th><th>Description</th></tr>
      <tr><td><code>GET /v1/fuel/b2b-intent-leads</code></td><td>$0.010 USDC</td><td><a href="https://apify.com/kuroxreal/b2b-intent-leads-ppe" target="_blank" rel="noopener">Apify Actor ($0.010)</a></td><td>Live B2B buying intent signals, founder launches &amp; tech stacks.</td></tr>
      <tr><td><code>GET /v1/fuel/llm-clean-markdown</code></td><td>$0.005 USDC</td><td><a href="https://apify.com/kuroxreal/llm-clean-markdown-ppe" target="_blank" rel="noopener">Apify Actor ($0.003)</a></td><td>Prompt-injection-safe RAG Markdown extractor.</td></tr>
      <tr><td><code>GET /v1/fuel/ecom-price-stock</code></td><td>$0.005 USDC</td><td><a href="https://apify.com/kuroxreal/ecom-price-stock-ppe" target="_blank" rel="noopener">Apify Actor ($0.003)</a></td><td>Real-time Shopify &amp; Schema.org prices, stock &amp; variants.</td></tr>
      <tr><td><code>GET /v1/fuel/sdk-live-spec</code></td><td>$0.005 USDC</td><td><a href="/v1/preview/sdk-live-spec">Free Preview</a></td><td>Live PyPI &amp; npm release metadata and breaking warnings.</td></tr>
      <tr><td><code>POST /v1/fuel/reverse-engineer</code></td><td>$0.020 USDC</td><td><a href="https://apify.com/kuroxreal/reverse-engineer-anything" target="_blank" rel="noopener">Apify Actor ($0.015)</a></td><td>Reverse Engineer Anything (REA): hidden JSON/hydration APIs &amp; OpenAPI 3.1.</td></tr>
    </table>
  </div>

  <div class="card" id="custom-builds">
    <h3>🛠️ Pay-Per-Call Access &amp; Async Custom Builds</h3>
    <p>Pay per execution via gasless x402 V2 (Base <code>0x80E0Ae84679b7f11bE171DaADd492FBECf628cd6</code> or Solana ATA <code>DD3A7jaXFeHcif9eYj6Vhomuxypat5Yxi8ow6wxz27yL</code>) or by credit card on <a href="https://apify.com/kuroxreal" target="_blank" rel="noopener">Apify Store</a> — zero prepaid lock-in.</p>
    <p>Need bespoke B2B lead exports, custom site reverse-engineering, or Apify actors (<strong>$49–$250 one-time</strong>)? Email <a href="mailto:armkhan18@gmail.com?subject=AgentFuel402%20Custom%20Build">armkhan18@gmail.com</a> directly — <strong>async email/text delivery only, zero calls required</strong>.</p>
  </div>

  <div class="card">
    <h3>Protocol Manifests &amp; Remote MCP</h3>
    <ul>
      <li><a href="/openapi.json">OpenAPI 3.1.0 Specification</a> &bull; <a href="/skill.md">skill.md</a> &bull; <a href="/llms.txt">llms.txt</a></li>
      <li><a href="/.well-known/x402.json">.well-known/x402.json</a> &bull; <a href="/.well-known/agent-card.json">.well-known/agent-card.json</a></li>
      <li><strong>MCP Remote Server:</strong> <code>https://agentfuel402.ak10082247.workers.dev/mcp</code> (Registry: <code>io.github.ak10082247-max/agentfuel402</code>)</li>
      <li><strong>Big 3 Security Siblings:</strong> <a href="https://canaryguard-402.onrender.com">CanaryGuard 402</a> &bull; <a href="https://rugshield-402.onrender.com">RugShield 402</a></li>
    </ul>
  </div>

  <script>
    async function tryPreview(ep) {
      const out = document.getElementById("previewOut");
      out.textContent = "Fetching " + ep + " ...";
      try {
        const res = await fetch(ep);
        const data = await res.json();
        out.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        out.textContent = "Preview error: " + err.message;
      }
    }
  </script>
</body>
</html>`, {
        status: 200,
        headers: { ...cors, "Content-Type": "text/html; charset=utf-8" }
      });
    }

    // OpenAPI Spec
    if (path === "/openapi.json") {
      const spec = {
        openapi: "3.1.0",
        info: {
          title: "AgentFuel402 API",
          version: "1.0.0",
          description: "High-frequency consumable B2B leads, e-commerce pricing, clean Markdown, and SDK live specs for autonomous AI agents via x402 and MCP."
        },
        servers: [{ url: "https://agentfuel402.ak10082247.workers.dev" }],
        paths: {
          "/v1/fuel/b2b-intent-leads": {
            get: {
              summary: "Fetch B2B Intent Leads",
              "x-payment-info": { amount: "50", currency: "usd", method: "stripe", intent: "charge" },
              responses: {
                "200": { description: "Verified live B2B intent leads data" },
                "402": { description: "Payment Required via x402 V2 (0.010 USDC on Base or Solana) or Stripe MPP ($0.50 USD + 7d Unified Key)" }
              }
            }
          },
          "/v1/fuel/llm-clean-markdown": {
            get: {
              summary: "Clean Markdown & Sanitizer",
              "x-payment-info": { amount: "50", currency: "usd", method: "stripe", intent: "charge" },
              parameters: [{ name: "url", in: "query", required: true, schema: { type: "string", example: "https://example.com" } }],
              responses: {
                "200": { description: "Clean Markdown with prompt-injection defense" },
                "402": { description: "Payment Required (0.005 USDC or $0.50 USD Stripe MPP)" }
              }
            }
          },
          "/v1/fuel/ecom-price-stock": {
            get: {
              summary: "E-Commerce Price & Stock Check",
              "x-payment-info": { amount: "50", currency: "usd", method: "stripe", intent: "charge" },
              parameters: [{ name: "url", in: "query", required: true, schema: { type: "string", example: "https://example.com" } }],
              responses: {
                "200": { description: "Live price, stock boolean, and SKU details" },
                "402": { description: "Payment Required (0.005 USDC or $0.50 USD Stripe MPP)" }
              }
            }
          },
          "/v1/fuel/sdk-live-spec": {
            get: {
              summary: "SDK Live Spec & Breaking Change Monitor",
              "x-payment-info": { amount: "50", currency: "usd", method: "stripe", intent: "charge" },
              parameters: [
                { name: "package", in: "query", required: true, schema: { type: "string", example: "mppx" } },
                { name: "ecosystem", in: "query", schema: { type: "string", enum: ["pypi", "npm"], default: "pypi" } }
              ],
              responses: {
                "200": { description: "Live package version and release notes" },
                "402": { description: "Payment Required (0.005 USDC or $0.50 USD Stripe MPP)" },
                "422": { description: "Upstream target unreachable (charged: false)" }
              }
            }
          },
          "/v1/fuel/reverse-engineer": {
            post: {
              summary: "Reverse Engineer Anything (REA)",
              description: "Detects frameworks, hidden REST/GraphQL endpoints, hydration state, and generates OpenAPI 3.1 specs for a target URL.",
              "x-payment-info": { amount: "50", currency: "usd", method: "stripe", intent: "charge" },
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    example: { url: "https://example.com" },
                    schema: {
                      type: "object",
                      properties: { url: { type: "string", format: "uri" } },
                      required: ["url"]
                    }
                  }
                }
              },
              responses: {
                "200": { description: "Extracted API endpoints, hydration state, and OpenAPI 3.1 spec" },
                "402": { description: "Payment Required (0.020 USDC or $0.50 USD Stripe MPP)" },
                "422": { description: "Upstream target unreachable (charged: false)" }
              }
            }
          },
          "/v1/store/products": {
            get: {
              summary: "List High-AOV Intelligence Store Products ($9.99-$39)",
              responses: { "200": { description: "JSON catalog of store datasets and audits" } }
            }
          },
          "/v1/store/buy": {
            post: {
              summary: "Purchase Store Dataset or Security Audit Certificate via x402 V2 (Base or Solana USDC) or Stripe MPP",
              "x-payment-info": { amount: "1900", currency: "usd", method: "stripe", intent: "charge" },
              requestBody: {
                required: true,
                content: {
                  "application/json": {
                    example: { sku: "base-alpha-feed", format: "json" },
                    schema: {
                      type: "object",
                      properties: {
                        sku: { type: "string", enum: ["base-alpha-feed", "b2b-startup-leads-500", "instant-security-audit"] },
                        format: { type: "string", enum: ["json", "csv", "html"] },
                        target: { type: "string", description: "Required for instant-security-audit (GitHub owner/repo, 0x address, or Solana mint)" }
                      },
                      required: ["sku"]
                    }
                  }
                }
              },
              responses: {
                "200": { description: "Fulfilled order with time-limited /v1/store/download?token=... links" },
                "402": { description: "Payment Required via x402 V2 (Base or Solana USDC) or Stripe MPP (method=stripe)" }
              }
            }
          },
          "/v1/mpp/pass": {
            post: {
              summary: "Mint Unified Kurox API Key via Stripe MPP Shared Payment Token (or x402 USDC)",
              description: "Settle $0.50 (7-day pass), $5.00 (30-day starter), or $19.00 (90-day pro) via MPP method=stripe Shared Payment Token to receive a unified sk_kurox_v1.* API key valid across AgentFuel402, CanaryGuard-402, and RugShield-402.",
              "x-payment-info": {
                amount: "50",
                currency: "usd",
                method: "stripe",
                intent: "charge"
              },
              requestBody: {
                required: false,
                content: {
                  "application/json": {
                    example: { tier: "pass" },
                    schema: {
                      type: "object",
                      properties: {
                        tier: { type: "string", enum: ["pass", "starter", "pro"], default: "pass" }
                      }
                    }
                  }
                }
              },
              responses: {
                "200": { description: "Minted unified sk_kurox_v1.* Bearer API key + Payment-Receipt header" },
                "402": { description: "MPP Payment Required (WWW-Authenticate: Payment ..., method=stripe) or x402 V2 USDC" }
              }
            }
          }
        }
      };
      return new Response(JSON.stringify(spec, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // skill.md
    if (path === "/skill.md") {
      return new Response(`---
name: agentfuel402
description: High-frequency consumable B2B buying intent leads, LLM-clean Markdown sanitization, live e-commerce price & stock monitoring, real-time SDK specs, and Reverse Engineer Anything (REA) via x402 dual-chain payment, Stripe MPP (method=stripe), and MCP.
---
# AgentFuel402 Skill

Provides live, non-cacheable consumable data feeds for AI agents:
1. \`/v1/fuel/b2b-intent-leads\` ($0.010 USDC / $0.50 Stripe MPP pass): Live startup launches, hiring signals, domains.
2. \`/v1/fuel/llm-clean-markdown\` ($0.005 USDC / $0.50 Stripe MPP pass): SSRF-safe Markdown extraction + prompt-injection defense.
3. \`/v1/fuel/ecom-price-stock\` ($0.005 USDC / $0.50 Stripe MPP pass): Shopify, WooCommerce & Schema.org price, stock, and variant tracker.
4. \`/v1/fuel/sdk-live-spec\` ($0.005 USDC / $0.50 Stripe MPP pass): Real-time PyPI & npm release versions and deprecation warnings.
5. \`/v1/fuel/reverse-engineer\` ($0.020 USDC / $0.50 Stripe MPP pass): Hidden REST/GraphQL endpoint discovery, hydration extraction, and OpenAPI 3.1 synthesis.
6. \`/v1/mpp/pass\` ($0.50 / $5.00 / $19.00 Stripe MPP): Mints unified \`sk_kurox_v1.*\` API key valid on AgentFuel402, CanaryGuard-402, and RugShield-402.
`, { status: 200, headers: { ...cors, "Content-Type": "text/markdown; charset=utf-8" } });
    }

    // llms.txt
    if (path === "/llms.txt") {
      return new Response(`# AgentFuel402 — Consumable Data Engine
Base URL: https://agentfuel402.ak10082247.workers.dev
Protocol: x402 V2 (Base Mainnet 0x80E0... / Solana Mainnet DD3A...) + Stripe MPP (method=stripe, networkId=${resolveStripeProfileId(env)}) + MCP JSON-RPC 2.0
Facilitator: PayAI (https://facilitator.payai.network)
Stripe Business Profile: https://stripe.com/@kurox_x402
Endpoints:
- /v1/fuel/b2b-intent-leads ($0.010 USDC): Intent signals from tech launches
- /v1/fuel/llm-clean-markdown ($0.005 USDC): Stripped DOM to Markdown with prompt injection defense
- /v1/fuel/ecom-price-stock ($0.005 USDC): Live Shopify/WooCommerce/Schema.org prices
- /v1/fuel/sdk-live-spec ($0.005 USDC): PyPI & npm latest versions & breaking warnings
- /v1/fuel/reverse-engineer ($0.020 USDC): Hidden APIs, hydration state & OpenAPI 3.1 synthesis
- /v1/mpp/pass ($0.50 / $5.00 / $19.00 USD Stripe MPP): Mints unified sk_kurox_v1.* API key usable across AgentFuel402, CanaryGuard-402 & RugShield-402
`, { status: 200, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
    }

    // .well-known/x402.json
    if (path === "/.well-known/x402.json" || path === "/.well-known/x402") {
      return new Response(JSON.stringify({
        x402Version: 2,
        name: "AgentFuel402",
        merchantAddressBase: MERCHANT_BASE,
        merchantAddressSolana: MERCHANT_SOLANA_ATA,
        facilitator: PAYAI_FACILITATOR,
        mpp: {
          method: "stripe",
          intent: "charge",
          networkId: resolveStripeProfileId(env),
          businessProfile: "https://stripe.com/@kurox_x402",
          paymentMethodTypes: ["card"],
          minAmountCents: STRIPE_MIN_USD_CENTS,
          passEndpoint: "/v1/mpp/pass",
        },
        endpoints: Object.keys(ROUTE_CONFIGS).map(k => ({
          path: k,
          name: ROUTE_CONFIGS[k].name,
          priceUsdc: (ROUTE_CONFIGS[k].amountMicro / 1e6).toFixed(3),
          amountMicro: ROUTE_CONFIGS[k].amountMicro
        }))
      }, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // .well-known/x402-trust.txt
    if (path === "/.well-known/x402-trust.txt") {
      return new Response(
        "x402-trust-verification=v1:MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2N_3Jb0vfMBJWvh0u-3aCVoALmiFZ135i3FgSDB7n2Ib-v6V_5CNH83Mv9Q_1ZR5UwXWotHyUEZ_0m2kcQqgsQ\n",
        { status: 200, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } }
      );
    }

    // .well-known/agent-card.json
    if (path === "/.well-known/agent-card.json") {
      return new Response(JSON.stringify({
        name: "AgentFuel402",
        description: "B2B Intent Leads, E-Commerce Price & Stock, LLM Clean Markdown, SDK Spec Feeds, and Reverse Engineer Anything (REA)",
        protocol: "x402-v2",
        mcpEndpoint: "https://agentfuel402.ak10082247.workers.dev/mcp",
        capabilities: ["b2b_intent_leads", "llm_clean_markdown", "ecom_price_stock", "sdk_live_spec", "reverse_engineer"]
      }, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // Free Preview Routes: /v1/preview/{feed}
    if (path.startsWith("/v1/preview/")) {
      const feedKey = path.replace("/v1/preview/", "");
      const previewHeaders = {
        ...cors,
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=60",
        "X-Fuel-Preview": "true"
      };

      try {
        if (feedKey === "b2b-intent-leads" || feedKey === "leads") {
          const data = await fetchB2BLeads(2);
          return new Response(JSON.stringify({ ...data, preview: true, full_feed_access: "Pay $0.010 USDC via x402 on /v1/fuel/b2b-intent-leads" }, null, 2), { status: 200, headers: previewHeaders });
        }
        if (feedKey === "llm-clean-markdown") {
          const previewTarget = url.searchParams.get("url") || "https://news.ycombinator.com";
          const data = await cleanMarkdownEngine(previewTarget);
          return new Response(JSON.stringify({ ...data, preview: true }, null, 2), { status: 200, headers: previewHeaders });
        }
        if (feedKey === "ecom-price-stock") {
          const previewProductUrl = url.searchParams.get("url") || "https://scrapeme.live/shop/Bulbasaur/";
          const data = await getEcomPriceStock(previewProductUrl);
          return new Response(JSON.stringify({ ...data, preview: true }, null, 2), { status: 200, headers: previewHeaders });
        }
        if (feedKey === "sdk-live-spec") {
          const pkg = url.searchParams.get("package") || "fastapi";
          const eco = url.searchParams.get("ecosystem") || "pypi";
          const data = await getSdkLiveSpec(pkg, eco);
          return new Response(JSON.stringify({ ...data, preview: true }, null, 2), { status: 200, headers: previewHeaders });
        }
      } catch (previewErr) {
        return new Response(JSON.stringify({
          status: "error",
          error: "upstream_preview_unavailable",
          charged: false,
          details: previewErr.message
        }, null, 2), { status: previewErr.httpStatus === 400 || previewErr.httpStatus === 403 ? previewErr.httpStatus : 502, headers: { ...cors, "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ error: "Unknown preview feed" }), { status: 404, headers: { ...cors, "Content-Type": "application/json" } });
    }

    // -------------------------------------------------------------------------
    // VIRAL LIVE SVG BADGE: /v1/badge/safety
    // -------------------------------------------------------------------------
    if (path === "/v1/badge/safety") {
      const targetUrl = (url.searchParams.get("target") || url.searchParams.get("url") || "").trim();
      let leftLabel = (url.searchParams.get("label") || "Kurox Edge Guard").trim();
      let rightStatus = (url.searchParams.get("status") || "Verified Live").trim();
      let rightColor = "#059669";

      if (targetUrl) {
        try {
          const clean = await cleanMarkdownEngine(targetUrl, true);
          const chars = clean?.markdown?.length || 0;
          const threats = Number(clean?.injections_neutralized || 0);
          leftLabel = url.searchParams.get("label") || "Kurox Safety";
          if (threats > 0) {
            rightStatus = `${threats} sanitized (${chars}c)`;
            rightColor = "#d97706";
          } else {
            rightStatus = `Clean (${chars} chars)`;
            rightColor = "#059669";
          }
        } catch {
          leftLabel = url.searchParams.get("label") || "Kurox Safety";
          rightStatus = "Target Unreachable";
          rightColor = "#dc2626";
        }
      }

      return new Response(renderShieldSvg(leftLabel, rightStatus, rightColor), {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": targetUrl ? "public, max-age=300" : "public, max-age=600"
        }
      });
    }

    // -------------------------------------------------------------------------
    // AGENTFUEL INTELLIGENCE STORE (/store & /v1/store/*)
    // High-AOV Digital Data Products & Instant Security Certificates ($9.99-$39)
    // -------------------------------------------------------------------------
    if (path === "/store" || path === "/store/") {
      return new Response(renderStoreHtml(url.origin), {
        status: 200,
        headers: { ...cors, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=60" }
      });
    }

    if (path === "/v1/store/products") {
      return new Response(JSON.stringify(buildStoreCatalogResponse(url.origin), null, 2), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=60" }
      });
    }

    if (path === "/v1/store/preview") {
      const product = resolveStoreProduct(url.searchParams.get("sku") || "base-alpha-feed");
      if (!product || product.requiresTarget) {
        return new Response(JSON.stringify({ error: "preview_available_for_datasets_only", available: ["base-alpha-feed", "b2b-startup-leads-500"] }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      let dataset;
      try {
        dataset = await getStoreDataset(product.id, env);
      } catch (dsErr) {
        return new Response(JSON.stringify({
          error: "dataset_temporarily_unavailable",
          product: product.id,
          message: dsErr?.message || "Upstream data source unavailable.",
          payment_collected: false,
        }), {
          status: dsErr?.httpStatus || 503,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const sample = product.id === "base-alpha-feed" ? (dataset?.tokens || []).slice(0, 2) : (dataset?.leads || []).slice(0, 2);
      return new Response(JSON.stringify({
        product: product.id,
        preview: true,
        compiled_at: dataset?.compiled_at || null,
        total_available: product.id === "base-alpha-feed" ? (dataset?.total_tokens || 0) : (dataset?.total_leads || 0),
        sample_rows: sample,
        purchase_stripe: `${url.origin}/v1/store/checkout?sku=${encodeURIComponent(product.id)}`,
        purchase_x402: `${url.origin}/v1/store/buy?sku=${encodeURIComponent(product.id)}`
      }, null, 2), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=60" }
      });
    }

    if (path === "/v1/store/checkout") {
      if (req.method !== "GET" && req.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      let bodyParams = {};
      if (req.method === "POST") {
        try { bodyParams = await req.json(); } catch { bodyParams = {}; }
      }
      const rawSku = url.searchParams.get("sku") || bodyParams.sku || "base-alpha-feed";
      const product = resolveStoreProduct(rawSku);
      if (!product) {
        return new Response(JSON.stringify({ error: "invalid_store_sku", available: Object.keys(STORE_PRODUCTS) }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }

      const rawTarget = String(url.searchParams.get("target") || bodyParams.target || "").trim();
      let cleanTarget = "";
      if (product.requiresTarget) {
        const check = validateAuditTarget(rawTarget);
        if (!check.valid) {
          return new Response(JSON.stringify({ error: "invalid_audit_target", message: check.error, charged: false }), {
            status: 400,
            headers: { ...cors, "Content-Type": "application/json" }
          });
        }
        cleanTarget = check.normalized;
      }

      const rawFmt = String(url.searchParams.get("format") || bodyParams.format || product.defaultFormat).toLowerCase();
      const fileFormat = product.formats.includes(rawFmt) ? rawFmt : product.defaultFormat;

      try {
        const session = await createStripeCheckoutSession({
          successUrl: `${url.origin}/v1/stripe/success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${url.origin}/store?canceled=1`,
          lineItems: [{
            price_data: {
              currency: "usd",
              unit_amount: product.amountCents,
              product_data: {
                name: product.name,
                description: cleanTarget ? `${product.tagline} Target: ${cleanTarget}` : product.tagline
              }
            },
            quantity: 1
          }],
          metadata: {
            kind: "store_product",
            sku: product.sku,
            product_id: product.id,
            file_format: fileFormat,
            ...(cleanTarget ? { target: cleanTarget } : {})
          }
        }, env);

        if (req.method === "POST" || url.searchParams.get("response") === "json") {
          return new Response(JSON.stringify({
            id: session.id,
            url: session.url,
            product_id: product.id,
            sku: product.sku,
            name: product.name,
            amount_cents: product.amountCents,
            target: cleanTarget || null
          }, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
        }
        return new Response(null, { status: 303, headers: { ...cors, Location: session.url } });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message, charged: false }), {
          status: err.httpStatus || 502,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
    }

    if (path === "/v1/store/buy" || path === "/v1/store/checkout/x402") {
      if (req.method !== "POST" && req.method !== "GET") {
        return new Response(JSON.stringify({ error: "Method not allowed", charged: false }), {
          status: 405,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      let bodyParams = {};
      if (req.method === "POST") {
        try { bodyParams = await req.json(); } catch { bodyParams = {}; }
      }
      const rawSku = url.searchParams.get("sku") || bodyParams.sku || "base-alpha-feed";
      const product = resolveStoreProduct(rawSku);
      if (!product) {
        return new Response(JSON.stringify({ error: "invalid_store_sku", available: Object.keys(STORE_PRODUCTS), charged: false }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }

      const rawTarget = String(url.searchParams.get("target") || bodyParams.target || "").trim();
      let cleanTarget = "";
      if (product.requiresTarget) {
        const check = validateAuditTarget(rawTarget);
        if (!check.valid) {
          return new Response(JSON.stringify({ error: "invalid_audit_target", message: check.error, charged: false }), {
            status: 400,
            headers: { ...cors, "Content-Type": "application/json" }
          });
        }
        cleanTarget = check.normalized;
      }

      const rawFmt = String(url.searchParams.get("format") || bodyParams.format || product.defaultFormat).toLowerCase();
      const fileFormat = product.formats.includes(rawFmt) ? rawFmt : product.defaultFormat;
      const storeCfg = {
        name: product.name,
        amountMicro: product.amountMicro,
        stripeCents: product.amountCents,
        priceDisplay: `$${(product.amountCents / 100).toFixed(2)} USDC`,
        description: product.tagline,
        inputSchema: {
          type: "object",
          properties: {
            sku: { type: "string" },
            format: { type: "string" },
            target: { type: "string" }
          }
        },
        outputSchema: {
          type: "object",
          properties: {
            status: { type: "string" },
            sku: { type: "string" },
            downloads: { type: "array" }
          }
        }
      };

      const mppHdr = extractPaymentSchemeHeader(req);
      const paymentHdr = req.headers.get("PAYMENT-SIGNATURE") || req.headers.get("X-PAYMENT") || req.headers.get("payment-signature");
      if (!mppHdr && !paymentHdr) {
        return await build402Challenge(req, path, undefined, storeCfg, env);
      }

      if (!hasSigningSecretConfigured(env)) {
        return new Response(JSON.stringify({
          status: "error",
          error: "signing_secret_not_configured",
          charged: false,
          message: "Store download signing key is not configured on this worker isolate."
        }, null, 2), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
      }

      let mppCredential = null;
      let paymentPrep = null;
      if (mppHdr) {
        try {
          mppCredential = parsePaymentCredentialToken(mppHdr);
          const pre = await verifyStripeChallengeAndCredential(mppCredential, env, [url.hostname, "agentfuel402.ak10082247.workers.dev"]);
          if (pre.amountCents < product.amountCents) {
            throw new Error(`Store SKU ${product.id} requires ${product.amountCents} cents`);
          }
        } catch (verifyErr) {
          return await build402Challenge(req, path, `Payment validation rejected: ${verifyErr.message}`, storeCfg, env);
        }
      } else {
        try {
          paymentPrep = await validateAndVerifyPayAI(req, path, paymentHdr, storeCfg);
        } catch (verifyErr) {
          return await build402Challenge(req, path, `Payment validation rejected: ${verifyErr.message}`, storeCfg, env);
        }
      }

      // Execute / verify deliverable BEFORE settling payment so buyers are never charged on bad targets
      let inlinePayload;
      try {
        if (product.id === "instant-security-audit") {
          inlinePayload = await runInstantSecurityAudit(cleanTarget, env.KUROX_SIGNING_SECRET, url.origin);
        } else {
          inlinePayload = await getStoreDataset(product.id, env);
          if (!inlinePayload) throw new UpstreamTargetError("Store dataset snapshot unavailable.", 502);
        }
      } catch (execErr) {
        return new Response(JSON.stringify({
          status: "error",
          error: "deliverable_generation_failed",
          charged: false,
          message: execErr.message
        }, null, 2), { status: execErr.httpStatus || 422, headers: { ...cors, "Content-Type": "application/json" } });
      }

      let receipt = null;
      let mppResult = null;
      try {
        if (mppCredential) {
          mppResult = await settleStripeMppCredential({
            credential: mppCredential,
            env,
            serviceSlug: "agentfuel402-store",
            expectedRealms: [url.hostname, "agentfuel402.ak10082247.workers.dev"],
            minAmountCents: product.amountCents
          });
          receipt = {
            transaction: mppResult.paymentIntentId,
            network: "stripe",
            payer: "stripe_spt"
          };
        } else {
          receipt = await settlePayAI(paymentPrep);
        }
      } catch (settleErr) {
        return new Response(JSON.stringify({
          status: "error",
          error: "settlement_failed",
          charged: false,
          message: `Settlement could not be completed: ${settleErr.message}`
        }, null, 2), { status: mppCredential ? 402 : 502, headers: { ...cors, "Content-Type": "application/json" } });
      }

      const now = Math.floor(Date.now() / 1000);
      const fmts = product.id === "instant-security-audit" ? ["json", "html"] : (fileFormat === "csv" ? ["csv", "json"] : ["json", "csv"]);
      const downloads = [];
      for (const fmt of fmts) {
        const dlToken = await signKuroxToken({
          typ: "store_download",
          sid: receipt.transaction,
          sku: product.sku,
          productId: product.id,
          format: fmt,
          ...(cleanTarget ? { target: cleanTarget } : {}),
          iat: now,
          exp: now + 7 * 24 * 60 * 60
        }, env.KUROX_SIGNING_SECRET, "dl_v1");
        downloads.push({
          format: fmt,
          filename: fmt === "csv" ? product.filenameCsv : fmt === "html" ? product.filenameHtml : product.filenameJson,
          url: `${url.origin}/v1/store/download?token=${encodeURIComponent(dlToken)}`
        });
      }

      const apiKey = await signKuroxToken({
        typ: "api_key",
        sid: receipt.transaction,
        sku: product.sku,
        tier: product.tier,
        iat: now,
        exp: now + product.bonusApiTtlSeconds
      }, env.KUROX_SIGNING_SECRET, "sk_kurox_v1");

      const b64Receipt = btoa(JSON.stringify(receipt));
      const storeOutHeaders = {
        ...cors,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "PAYMENT-RESPONSE": b64Receipt,
        "X-Payment-Response": b64Receipt,
        "X-Kurox-Api-Key": apiKey,
        "X-Kurox-Api-Key-Expires": new Date((now + product.bonusApiTtlSeconds) * 1000).toISOString(),
      };
      if (mppResult) {
        storeOutHeaders["Payment-Receipt"] = mppResult.receiptHeader;
      }
      return new Response(JSON.stringify({
        status: "fulfilled",
        paid: true,
        product_id: product.id,
        sku: product.sku,
        tx_hash: receipt.transaction,
        network: receipt.network,
        payer: receipt.payer,
        amount_micro: product.amountMicro.toString(),
        api_key: apiKey,
        downloads,
        deliverable: inlinePayload
      }, null, 2), {
        status: 200,
        headers: storeOutHeaders
      });
    }

    if (path === "/v1/store/download") {
      if (!hasSigningSecretConfigured(env)) {
        return new Response(JSON.stringify({ error: "download_verification_unavailable" }), {
          status: 503,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const token = url.searchParams.get("token") || "";
      if (!token) {
        return new Response(JSON.stringify({ error: "missing_token" }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const payload = await verifyKuroxToken(token, env.KUROX_SIGNING_SECRET, "dl_v1");
      if (!payload || payload.typ !== "store_download") {
        return new Response(JSON.stringify({ error: "invalid_or_expired_download_token" }), {
          status: 403,
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }
      const product = resolveStoreProduct(payload.productId || payload.sku);
      if (!product) {
        return new Response(JSON.stringify({ error: "invalid_store_product_token" }), {
          status: 403,
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }

      const rawFmt = String(url.searchParams.get("format") || payload.format || product.defaultFormat).toLowerCase();
      const fmt = product.formats.includes(rawFmt) ? rawFmt : product.defaultFormat;

      if (product.id === "instant-security-audit") {
        const target = String(payload.target || "").trim();
        if (!target) {
          return new Response(JSON.stringify({ error: "missing_audit_target_in_token" }), {
            status: 400,
            headers: { ...cors, "Content-Type": "application/json" }
          });
        }
        try {
          const report = await runInstantSecurityAudit(target, env.KUROX_SIGNING_SECRET, url.origin);
          if (fmt === "html") {
            return new Response(renderAuditCertificateHtml(report), {
              status: 200,
              headers: { ...cors, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
            });
          }
          if (fmt === "svg") {
            const badgeUrl = new URL(report.readme_badge_url);
            const svg = await verifyAndRenderSignedAuditBadge(badgeUrl.searchParams, env.KUROX_SIGNING_SECRET);
            return new Response(svg || "", {
              status: 200,
              headers: { ...cors, "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" }
            });
          }
          return new Response(JSON.stringify(report, null, 2), {
            status: 200,
            headers: {
              ...cors,
              "Content-Type": "application/json; charset=utf-8",
              "Content-Disposition": `attachment; filename="${product.filenameJson}"`,
              "Cache-Control": "no-store"
            }
          });
        } catch (auditErr) {
          return new Response(JSON.stringify({ error: auditErr.message }), {
            status: auditErr.httpStatus || 502,
            headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
          });
        }
      }

      let dataset;
      try {
        dataset = await getStoreDataset(product.id, env, url.searchParams.get("refresh") === "live");
      } catch (dsErr) {
        return new Response(JSON.stringify({ error: "dataset_unavailable", message: dsErr?.message || "Upstream dataset compilation unavailable." }), {
          status: dsErr?.httpStatus || 503,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      if (!dataset) {
        return new Response(JSON.stringify({ error: "dataset_unavailable" }), {
          status: 502,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      if (fmt === "csv") {
        const csvStr = product.id === "base-alpha-feed" ? baseAlphaToCsv(dataset) : b2bLeadsToCsv(dataset);
        return new Response(csvStr, {
          status: 200,
          headers: {
            ...cors,
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${product.filenameCsv}"`,
            "Cache-Control": "no-store"
          }
        });
      }
      return new Response(JSON.stringify(dataset, null, 2), {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${product.filenameJson}"`,
          "Cache-Control": "no-store"
        }
      });
    }

    if (path === "/v1/store/badge") {
      const svg = await verifyAndRenderSignedAuditBadge(url.searchParams, env?.KUROX_SIGNING_SECRET);
      if (!svg) {
        return new Response(JSON.stringify({ error: "invalid_or_unsigned_audit_badge" }), {
          status: 403,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      return new Response(svg, {
        status: 200,
        headers: { ...cors, "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" }
      });
    }

    // -------------------------------------------------------------------------
    // STRIPE INSTANT CHECKOUT, FULFILLMENT, DOWNLOAD & WEBHOOK ROUTES
    // -------------------------------------------------------------------------
    if (path === "/v1/checkout/api-key") {
      if (req.method !== "GET" && req.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...cors, "Content-Type": "application/json" } });
      }
      let bodyParams = {};
      if (req.method === "POST") {
        try { bodyParams = await req.json(); } catch { bodyParams = {}; }
      }
      const planKey = String(url.searchParams.get("plan") || bodyParams.plan || "starter").toLowerCase();
      const planCfg = API_KEY_PLANS[planKey];
      if (!planCfg) {
        return new Response(JSON.stringify({ error: "invalid_plan", available: Object.keys(API_KEY_PLANS) }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      try {
        const session = await createStripeCheckoutSession({
          successUrl: `${url.origin}/v1/stripe/success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${url.origin}/?canceled=1`,
          lineItems: [{
            price_data: {
              currency: "usd",
              unit_amount: planCfg.amountCents,
              product_data: {
                name: planCfg.name,
                description: planCfg.description
              }
            },
            quantity: 1
          }],
          metadata: { kind: "api_key", sku: planCfg.sku, plan: planCfg.id }
        }, env);

        if (req.method === "POST" || url.searchParams.get("format") === "json") {
          return new Response(JSON.stringify({
            id: session.id,
            url: session.url,
            plan: planCfg.id,
            sku: planCfg.sku,
            amount_cents: planCfg.amountCents
          }, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
        }
        return new Response(null, { status: 303, headers: { ...cors, Location: session.url } });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message, charged: false }), {
          status: err.httpStatus || 502,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
    }

    if (path === "/v1/checkout/bundle") {
      if (req.method !== "GET" && req.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...cors, "Content-Type": "application/json" } });
      }
      let bodyParams = {};
      if (req.method === "POST") {
        try { bodyParams = await req.json(); } catch { bodyParams = {}; }
      }
      const rawSku = String(url.searchParams.get("sku") || bodyParams.sku || "dual").toLowerCase();
      const dataPackMatch = Object.values(DATA_PACK_PLANS).find(
        (d) => rawSku === d.id || rawSku === d.sku,
      );
      if (dataPackMatch) {
        try {
          const session = await createStripeCheckoutSession({
            successUrl: `${url.origin}/v1/stripe/success?session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: "https://ak10082247-max.github.io/products.html?canceled=1",
            lineItems: [{
              price_data: {
                currency: "usd",
                unit_amount: dataPackMatch.amountCents,
                product_data: {
                  name: dataPackMatch.name,
                  description: dataPackMatch.description
                }
              },
              quantity: 1
            }],
            metadata: { kind: "data_pack", sku: dataPackMatch.sku }
          }, env);

          if (req.method === "POST" || url.searchParams.get("format") === "json") {
            return new Response(JSON.stringify({
              id: session.id,
              url: session.url,
              sku: dataPackMatch.sku,
              name: dataPackMatch.name,
              price: dataPackMatch.priceDisplay
            }, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
          }
          return new Response(null, { status: 303, headers: { ...cors, Location: session.url } });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message, charged: false }), {
            status: err.httpStatus || 502,
            headers: { ...cors, "Content-Type": "application/json" }
          });
        }
      }

      const aliasMap = {
        "canaryguard": BUNDLE_SKUS.canaryguard,
        "canaryguard-firewall-proxy-v1": BUNDLE_SKUS.canaryguard,
        "rugshield": BUNDLE_SKUS.rugshield,
        "rugshield-pretrade-scanner-v1": BUNDLE_SKUS.rugshield,
        "dual": BUNDLE_SKUS.dual,
        "kurox-security-suite-bundle-v1": BUNDLE_SKUS.dual,
      };
      const bundleCfg = aliasMap[rawSku];
      if (!bundleCfg) {
        return new Response(JSON.stringify({ error: "invalid_sku", available: [...Object.keys(BUNDLE_SKUS), "csv-pack"] }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      try {
        const session = await createStripeCheckoutSession({
          successUrl: `${url.origin}/v1/stripe/success?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: "https://ak10082247-max.github.io/products.html?canceled=1",
          lineItems: [{ price: bundleCfg.priceId, quantity: 1 }],
          metadata: { kind: "bundle", sku: bundleCfg.sku }
        }, env);

        if (req.method === "POST" || url.searchParams.get("format") === "json") {
          return new Response(JSON.stringify({
            id: session.id,
            url: session.url,
            sku: bundleCfg.sku,
            name: bundleCfg.name,
            price: bundleCfg.priceDisplay
          }, null, 2), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
        }
        return new Response(null, { status: 303, headers: { ...cors, Location: session.url } });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message, charged: false }), {
          status: err.httpStatus || 502,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
    }

    if (path === "/v1/stripe/success") {
      const sessionId = url.searchParams.get("session_id") || "";
      try {
        const fulfillment = await verifyCheckoutSessionAndMint(sessionId, url.origin, env);
        const accept = req.headers.get("Accept") || "";
        if (url.searchParams.get("format") === "json" || (accept.includes("application/json") && !accept.includes("text/html"))) {
          return new Response(JSON.stringify(fulfillment, null, 2), {
            status: 200,
            headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
          });
        }
        return new Response(renderFulfillmentHtml(fulfillment, url.origin), {
          status: 200,
          headers: { ...cors, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message, paid: false }, null, 2), {
          status: err.httpStatus || 500,
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }
    }

    if (path === "/v1/stripe/download") {
      if (!env?.KUROX_SIGNING_SECRET) {
        return new Response(JSON.stringify({ error: "download_verification_unavailable" }), {
          status: 503,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const token = url.searchParams.get("token") || "";
      if (!token) {
        return new Response(JSON.stringify({ error: "missing_token" }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const payload = await verifyKuroxToken(token, env.KUROX_SIGNING_SECRET, "dl_v1");
      if (payload && payload.typ === "download" && payload.bundle === DATA_PACK_PLANS["agency-pack"].sku) {
        const dataset = await getStoreDataset("b2b-startup-leads-500", env);
        const sliced = { ...(dataset || {}), leads: (dataset?.leads || []).slice(0, 200) };
        return new Response(b2bLeadsToCsv(sliced), {
          status: 200,
          headers: {
            ...cors,
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${DATA_PACK_PLANS["agency-pack"].filename}"`,
            "Cache-Control": "no-store"
          }
        });
      }
      if (payload && payload.typ === "download" && payload.bundle === DATA_PACK_PLANS["csv-pack"].sku) {
        const b2bResult = await fetchB2BLeads(25, "all");
        const leadRows = Array.isArray(b2bResult) ? b2bResult : (b2bResult?.leads || []);
        const header = [
          "company_name", "launch_headline", "domain", "source_url", "discussion_url",
          "author", "score", "comments_count", "detected_tech_stack", "hiring_intent",
          "intent_score", "estimated_stage"
        ];
        const rows = [header.join(",")];
        for (const lead of leadRows) {
          rows.push([
            lead.company_name,
            lead.launch_headline,
            lead.domain,
            lead.source_url,
            lead.discussion_url,
            lead.author,
            lead.score,
            lead.comments_count,
            Array.isArray(lead.detected_tech_stack) ? lead.detected_tech_stack.join(" | ") : "",
            lead.hiring_intent,
            lead.intent_score,
            lead.estimated_stage
          ].map(csvCell).join(","));
        }
        return new Response(rows.join("\r\n") + "\r\n", {
          status: 200,
          headers: {
            ...cors,
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${DATA_PACK_PLANS["csv-pack"].filename}"`,
            "Cache-Control": "no-store"
          }
        });
      }
      if (!payload || payload.typ !== "download" || !BUNDLE_ZIPS[payload.bundle]) {
        return new Response(JSON.stringify({ error: "invalid_or_expired_download_token" }), {
          status: 403,
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }
      const zip = BUNDLE_ZIPS[payload.bundle];
      const bytes = decodeBase64ToBytes(zip.base64);
      return new Response(bytes, {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${zip.filename}"`,
          "Content-Length": String(bytes.byteLength),
          "Cache-Control": "no-store"
        }
      });
    }

    if (path === "/v1/stripe/webhook") {
      if (req.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...cors, "Content-Type": "application/json" } });
      }
      if (!env?.STRIPE_WEBHOOK_SECRET) {
        return new Response(JSON.stringify({ error: "webhook_secret_not_configured" }), {
          status: 503,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const rawBody = await req.text();
      const sigHeader = req.headers.get("Stripe-Signature") || req.headers.get("stripe-signature") || "";
      const validSig = await verifyStripeWebhookSignature(rawBody, sigHeader, env.STRIPE_WEBHOOK_SECRET);
      if (!validSig) {
        return new Response(JSON.stringify({ error: "invalid_stripe_signature" }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      let event = {};
      try { event = JSON.parse(rawBody); } catch { event = {}; }
      return new Response(JSON.stringify({ received: true, type: event.type || "unknown" }), {
        status: 200,
        headers: { ...cors, "Content-Type": "application/json" }
      });
    }

    // Stateless $5.00 USDC Agency Pass Issuance: settles 5000000 atomic USDC -> mints 30-day HMAC-SHA256 Bearer key
    if (path === "/v1/pass/prepay") {
      if (req.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed", charged: false }), {
          status: 405,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }

      const paymentHdr = req.headers.get("PAYMENT-SIGNATURE") || req.headers.get("X-PAYMENT") || req.headers.get("payment-signature");
      if (!paymentHdr) {
        return await build402Challenge(req, "/v1/pass/prepay", undefined, PASS_PREPAY_CONFIG, env);
      }

      if (!hasSigningSecretConfigured(env)) {
        return new Response(JSON.stringify({
          status: "error",
          error: "signing_secret_not_configured",
          charged: false,
          message: "Pass signing key is not configured on this worker isolate."
        }, null, 2), {
          status: 503,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }

      let paymentPrep;
      try {
        paymentPrep = await validateAndVerifyPayAI(req, "/v1/pass/prepay", paymentHdr, PASS_PREPAY_CONFIG);
      } catch (verifyErr) {
        return await build402Challenge(req, "/v1/pass/prepay", `Payment validation rejected: ${verifyErr.message}`, PASS_PREPAY_CONFIG, env);
      }

      let receipt;
      try {
        receipt = await settlePayAI(paymentPrep);
      } catch (settleErr) {
        return new Response(JSON.stringify({
          status: "error",
          error: "settlement_failed",
          charged: false,
          message: `On-chain settlement could not be completed: ${settleErr.message}`
        }, null, 2), {
          status: 502,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }

      const expiryTs = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60;
      const apiKey = await signStatelessPassToken(receipt.transaction, expiryTs, env.KUROX_SIGNING_SECRET);
      const b64Receipt = btoa(JSON.stringify(receipt));

      return new Response(JSON.stringify({
        status: "active",
        api_key: apiKey,
        expires_at: new Date(expiryTs * 1000).toISOString(),
        expires_unix: expiryTs,
        tx_hash: receipt.transaction,
        network: receipt.network,
        payer: receipt.payer,
        amount_micro: PASS_PREPAY_CONFIG.amountMicro.toString(),
        usage: "Send Authorization: Bearer <api_key> or X-API-Key: <api_key> on /v1/fuel/* and /mcp"
      }, null, 2), {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "PAYMENT-RESPONSE": b64Receipt,
          "X-Payment-Response": b64Receipt
        }
      });
    }

    // Stripe MPP Pass Minting Route: settles $0.50 / $5.00 / $19.00 via MPP method="stripe" (or x402 USDC) -> sk_kurox_v1.* unified key
    if (path === "/v1/mpp/pass") {
      if (req.method !== "POST" && req.method !== "GET") {
        return new Response(JSON.stringify({ error: "Method not allowed", charged: false }), {
          status: 405,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      let bodyParams = {};
      if (req.method === "POST") {
        try { bodyParams = await req.json(); } catch { bodyParams = {}; }
      }
      const tierKey = String(url.searchParams.get("tier") || bodyParams.tier || "pass").toLowerCase();
      const plan = MPP_PASS_PLANS[tierKey];
      if (!plan) {
        return new Response(JSON.stringify({ error: "invalid_tier", available: Object.keys(MPP_PASS_PLANS), charged: false }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const mppPassCfg = {
        name: plan.name,
        amountMicro: plan.amountCents * 10000,
        stripeCents: plan.amountCents,
        priceDisplay: `$${(plan.amountCents / 100).toFixed(2)} USD`,
        description: `${plan.name} — Valid across AgentFuel402, CanaryGuard-402, and RugShield-402`,
        inputSchema: { type: "object", properties: { tier: { type: "string", enum: ["pass", "starter", "pro"] } } },
        outputSchema: { type: "object", properties: { status: { type: "string" }, api_key: { type: "string" } } }
      };

      const mppHdr = extractPaymentSchemeHeader(req);
      const paymentHdr = req.headers.get("PAYMENT-SIGNATURE") || req.headers.get("X-PAYMENT") || req.headers.get("payment-signature");
      if (!mppHdr && !paymentHdr) {
        return await build402Challenge(req, path, undefined, mppPassCfg, env);
      }

      if (!hasSigningSecretConfigured(env)) {
        return new Response(JSON.stringify({
          status: "error",
          error: "signing_secret_not_configured",
          charged: false,
          message: "Pass signing key is not configured on this worker isolate."
        }, null, 2), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
      }

      if (mppHdr) {
        try {
          const credential = parsePaymentCredentialToken(mppHdr);
          const mppRes = await settleStripeMppCredential({
            credential,
            env,
            serviceSlug: "agentfuel402-mpp-pass",
            expectedRealms: [url.hostname, "agentfuel402.ak10082247.workers.dev"],
            minAmountCents: plan.amountCents
          });
          return new Response(JSON.stringify({
            status: "active",
            method: "stripe",
            tier: mppRes.tier,
            sku: mppRes.sku,
            api_key: mppRes.apiKey,
            expires_at: mppRes.apiKeyExpiresAt,
            payment_intent: mppRes.paymentIntentId,
            amount_cents: mppRes.amountCents,
            currency: mppRes.currency,
            valid_on: [
              "https://agentfuel402.ak10082247.workers.dev",
              "https://canaryguard-402.onrender.com",
              "https://rugshield-402.onrender.com"
            ],
            usage: "Send Authorization: Bearer <api_key> or X-API-Key: <api_key>"
          }, null, 2), {
            status: 200,
            headers: {
              ...cors,
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
              "Payment-Receipt": mppRes.receiptHeader,
              "X-Kurox-Auth": "stripe-mpp",
              "X-Kurox-Tier": mppRes.tier,
              "X-Kurox-Api-Key": mppRes.apiKey,
              "X-Kurox-Api-Key-Expires": mppRes.apiKeyExpiresAt
            }
          });
        } catch (err) {
          if (err?.httpStatus === 503) {
            return new Response(JSON.stringify({ status: "error", error: "stripe_mpp_unavailable", charged: false, message: err.message }), {
              status: 503,
              headers: { ...cors, "Content-Type": "application/json" }
            });
          }
          return await build402Challenge(req, path, `Payment validation rejected: ${err.message}`, mppPassCfg, env);
        }
      }

      let paymentPrep;
      try {
        paymentPrep = await validateAndVerifyPayAI(req, path, paymentHdr, mppPassCfg);
      } catch (verifyErr) {
        return await build402Challenge(req, path, `Payment validation rejected: ${verifyErr.message}`, mppPassCfg, env);
      }
      let receipt;
      try {
        receipt = await settlePayAI(paymentPrep);
      } catch (settleErr) {
        return new Response(JSON.stringify({
          status: "error",
          error: "settlement_failed",
          charged: false,
          message: `On-chain settlement could not be completed: ${settleErr.message}`
        }, null, 2), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const expSec = nowSec + plan.durationSeconds;
      const apiKey = await signKuroxToken({
        typ: "api_key",
        sid: receipt.transaction,
        sku: plan.sku,
        tier: plan.tier,
        iat: nowSec,
        exp: expSec
      }, env.KUROX_SIGNING_SECRET, "sk_kurox_v1");
      const b64Receipt = btoa(JSON.stringify(receipt));
      return new Response(JSON.stringify({
        status: "active",
        method: "x402",
        tier: plan.tier,
        sku: plan.sku,
        api_key: apiKey,
        expires_at: new Date(expSec * 1000).toISOString(),
        tx_hash: receipt.transaction,
        network: receipt.network,
        payer: receipt.payer,
        valid_on: [
          "https://agentfuel402.ak10082247.workers.dev",
          "https://canaryguard-402.onrender.com",
          "https://rugshield-402.onrender.com"
        ],
        usage: "Send Authorization: Bearer <api_key> or X-API-Key: <api_key>"
      }, null, 2), {
        status: 200,
        headers: {
          ...cors,
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "PAYMENT-RESPONSE": b64Receipt,
          "X-Payment-Response": b64Receipt,
          "X-Kurox-Api-Key": apiKey,
          "X-Kurox-Api-Key-Expires": new Date(expSec * 1000).toISOString()
        }
      });
    }

    // Internal signed relay endpoint for sibling Kurox services (CanaryGuard / RugShield)
    if (path === "/internal/mpp/stripe/verify") {
      if (req.method !== "POST") {
        return new Response(JSON.stringify({ ok: false, error: "Method not allowed", charged: false }), {
          status: 405,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      const rawBody = await req.text();
      let relayAuth;
      try {
        relayAuth = await verifyInternalMppRelayRequest(req, rawBody, env);
      } catch (authErr) {
        return new Response(JSON.stringify({ ok: false, error: "unauthorized_internal_relay", message: authErr.message, charged: false }), {
          status: authErr.httpStatus || 401,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: "invalid_json", charged: false }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }
      try {
        const expectedRealms = payload.expectedRealm
          ? [String(payload.expectedRealm), ...ALLOWED_INTERNAL_REALMS]
          : Array.from(ALLOWED_INTERNAL_REALMS);
        const settled = await settleStripeMppCredential({
          credential: payload.credential,
          env,
          serviceSlug: payload.service || relayAuth.service,
          expectedRealms,
          minAmountCents: Math.max(STRIPE_MIN_USD_CENTS, Number(payload.minAmountCents) || STRIPE_MIN_USD_CENTS),
        });
        return new Response(JSON.stringify(settled), {
          status: 200,
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      } catch (settleErr) {
        return new Response(JSON.stringify({
          ok: false,
          charged: false,
          error: "stripe_mpp_verification_failed",
          message: settleErr.message
        }), {
          status: settleErr.httpStatus || 402,
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }
    }

    // -------------------------------------------------------------------------
    // MCP JSON-RPC 2.0 HANDLER: /mcp
    // -------------------------------------------------------------------------
    if (path === "/mcp") {
      if (req.method !== "POST") {
        return new Response(JSON.stringify({ error: "MCP server requires POST requests" }), { status: 405, headers: cors });
      }

      let rpcBody;
      try {
        rpcBody = await req.json();
      } catch {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }), { status: 400, headers: cors });
      }

      const { method, id, params } = rpcBody;
      const clientIp = req.headers.get("cf-connecting-ip") || "unknown";

      // 1. initialize
      if (method === "initialize") {
        return new Response(JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            serverInfo: { name: "agentfuel402", version: "1.0.0" },
            capabilities: { tools: { listChanged: false } }
          }
        }), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
      }

      // 2. ping
      if (method === "ping") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: {} }), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
      }

      // 3. notifications/initialized
      if (method === "notifications/initialized") {
        return new Response(null, { status: 204, headers: cors });
      }

      // 4. tools/list
      if (method === "tools/list") {
        const tools = [
          {
            name: "fuel_b2b_leads",
            description: "Fetches live, real-time B2B buying intent signals, new tech launches from Show HN, tech stacks, domains, and hiring flags. Cost: $0.010 USDC via x402.",
            inputSchema: ROUTE_CONFIGS["/v1/fuel/b2b-intent-leads"].inputSchema
          },
          {
            name: "fuel_clean_markdown",
            description: "Fetches any public URL, strips noise, sanitizes prompt injection attempts, and returns clean LLM Markdown and token counts. Cost: $0.005 USDC via x402.",
            inputSchema: ROUTE_CONFIGS["/v1/fuel/llm-clean-markdown"].inputSchema
          },
          {
            name: "fuel_ecom_price_stock",
            description: "Fetches live price, currency, in-stock boolean, and SKU variants from any Shopify or Schema.org product URL. Cost: $0.005 USDC via x402.",
            inputSchema: ROUTE_CONFIGS["/v1/fuel/ecom-price-stock"].inputSchema
          },
          {
            name: "fuel_sdk_spec",
            description: "Queries live PyPI and npm registries to verify latest stable package versions, release notes, and breaking change warnings. Cost: $0.005 USDC via x402.",
            inputSchema: ROUTE_CONFIGS["/v1/fuel/sdk-live-spec"].inputSchema
          },
          {
            name: "fuel_reverse_engineer",
            description: "Deep reverse-engineering of target web platform: extracts hidden internal REST/GraphQL endpoints, hydration state (__NEXT_DATA__, Redux, JSON-LD), auto-generates OpenAPI 3.1 spec and zero-scrape Python/cURL bypass code. Cost: $0.020 USDC via x402.",
            inputSchema: ROUTE_CONFIGS["/v1/fuel/reverse-engineer"].inputSchema
          }
        ];
        return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { tools } }), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
      }

      // 5. tools/call
      if (method === "tools/call") {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        const toolRoute = MCP_TOOL_ROUTES[toolName];

        if (!toolRoute) {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `Tool '${toolName}' not found` } }), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
        }

        const isRapidApi = hasValidRapidApiSecret(req, env);
        const bearerAuth = isRapidApi ? { present: false, valid: false } : await authenticateBearerApiKey(req, env);
        if (bearerAuth.present && !bearerAuth.valid) {
          return new Response(JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32001, message: bearerAuth.error }
          }), { status: bearerAuth.status || 401, headers: { ...cors, "Content-Type": "application/json" } });
        }

        // Step 1: Verify payment authorization BEFORE tool execution (or bypass via verified Kurox Bearer API key, Stripe MPP, or RapidAPI proxy secret)
        let paymentPrep = null;
        let mppCredential = null;
        if (!isRapidApi && !bearerAuth.valid) {
          const mppHttpHdr = extractPaymentSchemeHeader(req);
          const mppMetaCred = params?._meta?.["org.paymentauth/credential"];
          const paymentHdr = req.headers.get("PAYMENT-SIGNATURE") || req.headers.get("X-PAYMENT") || params?._meta?.["x402/payment"];

          if (!mppHttpHdr && !mppMetaCred && !paymentHdr) {
            return await mcpPaymentRequiredResponse(
              cors,
              id,
              req,
              toolRoute,
              "Payment required: attach Stripe MPP (Authorization: Payment / _meta['org.paymentauth/credential']), x402 payment (_meta['x402/payment'] / PAYMENT-SIGNATURE), or Authorization: Bearer sk_kurox_v1.*",
              env
            );
          }

          if (mppHttpHdr || mppMetaCred) {
            try {
              mppCredential = mppHttpHdr
                ? parsePaymentCredentialToken(mppHttpHdr)
                : (typeof mppMetaCred === "string"
                    ? parsePaymentCredentialToken(`Payment ${mppMetaCred}`)
                    : normalizeCredentialObject(mppMetaCred));
              await verifyStripeChallengeAndCredential(mppCredential, env, [url.hostname, "agentfuel402.ak10082247.workers.dev"]);
            } catch (verifyErr) {
              return await mcpPaymentRequiredResponse(cors, id, req, toolRoute, `Stripe MPP validation rejected: ${verifyErr.message}`, env);
            }
          } else {
            try {
              paymentPrep = await validateAndVerifyPayAI(req, toolRoute, paymentHdr);
            } catch (verifyErr) {
              return await mcpPaymentRequiredResponse(cors, id, req, toolRoute, `Payment validation rejected: ${verifyErr.message}`, env);
            }
          }
        }

        // Step 2: Execute tool cleanly (never settle if target fails)
        let toolResult;
        try {
          if (toolName === "fuel_b2b_leads") {
            toolResult = await fetchB2BLeads(toolArgs.limit || 5, toolArgs.category || "all");
          } else if (toolName === "fuel_clean_markdown") {
            if (!toolArgs.url) throw new UpstreamTargetError("Missing required 'url' parameter.", 400);
            toolResult = await cleanMarkdownEngine(toolArgs.url, toolArgs.strip_images);
          } else if (toolName === "fuel_ecom_price_stock") {
            if (!toolArgs.url) throw new UpstreamTargetError("Missing required 'url' parameter.", 400);
            toolResult = await getEcomPriceStock(toolArgs.url);
          } else if (toolName === "fuel_sdk_spec") {
            if (!toolArgs.package) throw new UpstreamTargetError("Missing required 'package' parameter.", 400);
            toolResult = await getSdkLiveSpec(toolArgs.package, toolArgs.ecosystem || "pypi");
          } else if (toolName === "fuel_reverse_engineer") {
            if (!toolArgs.url) throw new UpstreamTargetError("Missing required 'url' parameter.", 400);
            toolResult = await reverseEngineerEngine(toolArgs.url);
          }
        } catch (callErr) {
          return new Response(JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ error: callErr.message }) }],
              isError: true
            }
          }), { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
        }

        // Step 3: Settle verified payment AFTER successful execution
        let meta = {};
        const mcpOutHeaders = { ...cors, "Content-Type": "application/json" };
        if (isRapidApi) {
          meta["rapidapi/auth"] = { mode: "proxy-secret" };
        }
        if (bearerAuth.valid) {
          meta["kurox/auth"] = { mode: "bearer-api-key", tier: bearerAuth.payload.tier, sid: bearerAuth.payload.sid };
        }
        if (mppCredential) {
          try {
            const mppSettlement = await settleStripeMppCredential({
              credential: mppCredential,
              env,
              serviceSlug: "agentfuel402-mcp",
              expectedRealms: [url.hostname, "agentfuel402.ak10082247.workers.dev"],
              minAmountCents: STRIPE_MIN_USD_CENTS
            });
            meta["org.paymentauth/receipt"] = mppSettlement.receipt;
            meta["kurox/api-key"] = {
              api_key: mppSettlement.apiKey,
              expires_at: mppSettlement.apiKeyExpiresAt,
              tier: mppSettlement.tier,
            };
            mcpOutHeaders["Payment-Receipt"] = mppSettlement.receiptHeader;
            mcpOutHeaders["X-Kurox-Api-Key"] = mppSettlement.apiKey;
            mcpOutHeaders["X-Kurox-Api-Key-Expires"] = mppSettlement.apiKeyExpiresAt;
            mcpOutHeaders["X-Kurox-Auth"] = "stripe-mpp";
          } catch (settleErr) {
            return await mcpPaymentRequiredResponse(cors, id, req, toolRoute, `Stripe MPP settlement failed: ${settleErr.message}`, env);
          }
        } else if (paymentPrep) {
          try {
            const receipt = await settlePayAI(paymentPrep);
            meta["x402/payment-response"] = receipt;
          } catch (settleErr) {
            return await mcpPaymentRequiredResponse(cors, id, req, toolRoute, `Settlement failed: ${settleErr.message}`, env);
          }
        }

        return new Response(JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(toolResult, null, 2) }],
            isError: false,
            _meta: meta
          }
        }), { status: 200, headers: mcpOutHeaders });
      }

      return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }), { status: 200, headers: cors });
    }

    // -------------------------------------------------------------------------
    // THE CONSUMABLE DATA ROUTES: /v1/fuel/*
    // -------------------------------------------------------------------------
    if (ROUTE_CONFIGS[path]) {
      const cfg = ROUTE_CONFIGS[path];

      const isRapidApi = hasValidRapidApiSecret(req, env);
      const bearerAuth = isRapidApi ? { present: false, valid: false } : await authenticateBearerApiKey(req, env);
      if (bearerAuth.present && !bearerAuth.valid) {
        return new Response(JSON.stringify({
          status: "error",
          error: "invalid_api_key",
          charged: false,
          message: bearerAuth.error
        }, null, 2), {
          status: bearerAuth.status || 401,
          headers: { ...cors, "Content-Type": "application/json" }
        });
      }

      // Step 1: Pre-Verify Payment Authorization (Stripe MPP or PayAI x402) before execution
      let paymentPrep = null;
      let mppCredential = null;
      if (!isRapidApi && !bearerAuth.valid) {
        const mppHdr = extractPaymentSchemeHeader(req);
        const paymentHdr = req.headers.get("PAYMENT-SIGNATURE") || req.headers.get("X-PAYMENT") || req.headers.get("payment-signature");

        if (!mppHdr && !paymentHdr) {
          return await build402Challenge(req, path, undefined, null, env);
        }

        if (mppHdr) {
          try {
            mppCredential = parsePaymentCredentialToken(mppHdr);
            await verifyStripeChallengeAndCredential(mppCredential, env, [url.hostname, "agentfuel402.ak10082247.workers.dev"]);
          } catch (verifyErr) {
            return await build402Challenge(req, path, `Stripe MPP validation rejected: ${verifyErr.message}`, null, env);
          }
        } else {
          try {
            paymentPrep = await validateAndVerifyPayAI(req, path, paymentHdr);
          } catch (verifyErr) {
            // Negative test proof: invalid or dummy payment headers return HTTP 402 with details
            return await build402Challenge(req, path, `Payment validation rejected: ${verifyErr.message}`, null, env);
          }
        }
      }

      // Extract Input Parameters
      let inputParams = {};
      if (req.method === "POST") {
        try { inputParams = await req.json(); } catch { inputParams = {}; }
      }
      for (const [k, v] of url.searchParams.entries()) {
        inputParams[k] = v;
      }

      // Step 2: Execute Target Engine (Fetch target content)
      let resultData;
      try {
        if (path === "/v1/fuel/b2b-intent-leads") {
          const limit = parseInt(inputParams.limit || "10", 10);
          const category = inputParams.category || "all";
          resultData = await fetchB2BLeads(limit, category);
        } else if (path === "/v1/fuel/llm-clean-markdown") {
          const targetUrl = inputParams.url;
          if (!targetUrl) throw new UpstreamTargetError("Missing required 'url' parameter.", 400);
          resultData = await cleanMarkdownEngine(targetUrl, inputParams.strip_images === "true" || inputParams.strip_images === true);
        } else if (path === "/v1/fuel/ecom-price-stock") {
          const targetUrl = inputParams.url;
          if (!targetUrl) throw new UpstreamTargetError("Missing required 'url' parameter.", 400);
          resultData = await getEcomPriceStock(targetUrl);
        } else if (path === "/v1/fuel/sdk-live-spec") {
          const pkg = inputParams.package;
          const eco = inputParams.ecosystem || "pypi";
          if (!pkg) throw new UpstreamTargetError("Missing required 'package' parameter.", 400);
          resultData = await getSdkLiveSpec(pkg, eco);
        } else if (path === "/v1/fuel/reverse-engineer") {
          const targetUrl = inputParams.url;
          if (!targetUrl) throw new UpstreamTargetError("Missing required 'url' parameter.", 400);
          resultData = await reverseEngineerEngine(targetUrl);
        }

        if (!resultData || (resultData.markdown !== undefined && !resultData.markdown)) {
          throw new UpstreamTargetError("Target returned empty content.", 422);
        }
      } catch (fetchErr) {
        // UPSTREAM TARGET UNREACHABLE OR 404: RETURN HTTP 422 WITHOUT CALLING /settle!
        return new Response(JSON.stringify({
          error: "upstream_target_unreachable",
          charged: false,
          details: fetchErr.message,
          http_status: fetchErr.httpStatus || 404
        }, null, 2), {
          status: 422,
          headers: {
            ...cors,
            "Content-Type": "application/json"
          }
        });
      }

      // Step 3: Target data is confirmed valid! Now settle payment (Stripe MPP or PayAI x402)
      let receipt = null;
      let mppSettlement = null;
      if (mppCredential) {
        try {
          mppSettlement = await settleStripeMppCredential({
            credential: mppCredential,
            env,
            serviceSlug: "agentfuel402",
            expectedRealms: [url.hostname, "agentfuel402.ak10082247.workers.dev"],
            minAmountCents: STRIPE_MIN_USD_CENTS
          });
        } catch (settleErr) {
          if (settleErr?.httpStatus === 503) {
            return new Response(JSON.stringify({ error: "stripe_mpp_unavailable", charged: false, message: settleErr.message }), {
              status: 503,
              headers: { ...cors, "Content-Type": "application/json" }
            });
          }
          return await build402Challenge(req, path, `Stripe MPP settlement rejected: ${settleErr.message}`, null, env);
        }
      } else if (paymentPrep) {
        try {
          receipt = await settlePayAI(paymentPrep);
        } catch (settleErr) {
          return new Response(JSON.stringify({
            error: "settlement_failed",
            charged: false,
            message: `On-chain settlement could not be completed: ${settleErr.message}`
          }, null, 2), {
            status: 502,
            headers: { ...cors, "Content-Type": "application/json" }
          });
        }
      }

      const outHeaders = {
        ...cors,
        "Content-Type": "application/json",
        "Cache-Control": "no-store, max-age=10",
        "X-Fuel-Freshness": "live"
      };

      if (isRapidApi) {
        outHeaders["X-RapidAPI-Bypass"] = "active";
      }

      if (bearerAuth.valid) {
        outHeaders["X-Kurox-Auth"] = "bearer-api-key";
        outHeaders["X-Kurox-Tier"] = bearerAuth.payload.tier || "api_key";
      }

      if (mppSettlement) {
        outHeaders["Payment-Receipt"] = mppSettlement.receiptHeader;
        outHeaders["X-Kurox-Auth"] = "stripe-mpp";
        outHeaders["X-Kurox-Tier"] = mppSettlement.tier;
        outHeaders["X-Kurox-Api-Key"] = mppSettlement.apiKey;
        outHeaders["X-Kurox-Api-Key-Expires"] = mppSettlement.apiKeyExpiresAt;
      }

      if (receipt) {
        outHeaders["PAYMENT-RESPONSE"] = btoa(JSON.stringify(receipt));
        outHeaders["X-Payment-Response"] = btoa(JSON.stringify(receipt));
      }

      return new Response(JSON.stringify(resultData, null, 2), { status: 200, headers: outHeaders });
    }

    // Default 404
    return new Response(JSON.stringify({ error: "Route not found", available_endpoints: Object.keys(ROUTE_CONFIGS) }), {
      status: 404,
      headers: { ...cors, "Content-Type": "application/json" }
    });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname.startsWith("/v1/preview/")) {
      const t0 = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
      const cache = typeof caches !== "undefined" && caches.default ? caches.default : null;
      const cacheKey = new Request(url.toString(), { method: "GET" });

      if (cache) {
        const cached = await cache.match(cacheKey);
        if (cached) {
          const hitHeaders = new Headers(cached.headers);
          for (const [k, v] of Object.entries(corsHeaders(req))) {
            hitHeaders.set(k, v);
          }
          const hitMs = Number(((typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now()) - t0).toFixed(2));
          hitHeaders.set("X-Edge-Cache", "HIT");
          hitHeaders.set("Server-Timing", `edge-cache;dur=${hitMs}`);
          return new Response(cached.body, { status: cached.status, headers: hitHeaders });
        }
      }

      const res = await handleWorkerFetch(req, env, ctx);
      const missMs = Number(((typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now()) - t0).toFixed(2));
      if (res.status === 200) {
        const missHeaders = new Headers(res.headers);
        if (!missHeaders.has("Cache-Control")) {
          missHeaders.set("Cache-Control", "public, max-age=60");
        }
        missHeaders.set("X-Edge-Cache", "MISS");
        missHeaders.set("Server-Timing", `edge-worker;dur=${missMs}`);
        const outRes = new Response(res.body, { status: res.status, headers: missHeaders });
        if (cache && ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(cache.put(cacheKey, outRes.clone()));
        }
        return outRes;
      }
      return res;
    }

    return await handleWorkerFetch(req, env, ctx);
  }
};
