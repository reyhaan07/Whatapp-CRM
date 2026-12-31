import dotenv from 'dotenv';
dotenv.config({ quiet: true });

const env = process.env;
const port = Number(env.PORT) || 3000;
const digits = (s) => String(s || '').replace(/\D/g, '');

export const config = {
  port,
  baseUrl: (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  // DRY_RUN=true: no real WhatsApp calls. Outgoing messages are logged and kept at GET /dev/outbox,
  // and media IDs are read from ./samples/<mediaId>.jpg. Used by `npm run simulate`.
  dryRun: env.DRY_RUN === 'true',
  brandName: env.BRAND_NAME || 'Listing Bot',

  // Which WhatsApp gateway carries messages: "meta" (WhatsApp Cloud API) or "twilio".
  // Defaults to twilio when TWILIO_ACCOUNT_SID is set.
  channel: (env.WHATSAPP_PROVIDER || (env.TWILIO_ACCOUNT_SID ? 'twilio' : 'meta')).toLowerCase(),

  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID || '',
    authToken: env.TWILIO_AUTH_TOKEN || '',
    // Sandbox number by default. Use your own approved sender later, e.g. whatsapp:+919876543210
    from: env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886',
    // Approved Content Template for lead alerts outside the 24h window (optional)
    leadContentSid: env.TWILIO_LEAD_CONTENT_SID || '',
  },

  wa: {
    token: env.WHATSAPP_TOKEN || '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
    verifyToken: env.WHATSAPP_VERIFY_TOKEN || '',
    appSecret: env.WHATSAPP_APP_SECRET || '',
    graphVersion: env.GRAPH_VERSION || 'v25.0',
    leadTemplate: env.LEAD_TEMPLATE_NAME || '',
    leadTemplateLang: env.LEAD_TEMPLATE_LANG || 'en',
  },

  ai: {
    provider: (env.AI_PROVIDER || 'mock').toLowerCase(), // openai | anthropic | cohere | mock
    openaiKey: env.OPENAI_API_KEY || '',
    openaiModel: env.OPENAI_MODEL || '',
    anthropicKey: env.ANTHROPIC_API_KEY || '',
    anthropicModel: env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
    cohereKey: env.COHERE_API_KEY || '',
    // Must be a Cohere model that accepts images
    cohereModel: env.COHERE_MODEL || 'command-a-vision-07-2025',
    maxImages: Number(env.AI_MAX_IMAGES) || 8,
  },

  // Telegram bot (free, no verification). Create one with @BotFather and set TELEGRAM_BOT_TOKEN.
  telegram: {
    token: (env.TELEGRAM_BOT_TOKEN || '').trim(),
    // Optional: only these Telegram chat IDs may create listings (comma-separated). Empty = anyone.
    allowedIds: (env.TELEGRAM_ALLOWED_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  },

  // Postgres connection string (Supabase → Connect → Session pooler).
  // NEON_DATABASE_URL wins when set. DATABASE_URL (the old Supabase one) then only serves a one-time copy
  // of the existing data into the new database on startup (see src/migrate.js).
  databaseUrl: env.NEON_DATABASE_URL || env.DATABASE_URL || '',
  migrateFromUrl: env.NEON_DATABASE_URL && env.DATABASE_URL && env.DATABASE_URL !== env.NEON_DATABASE_URL ? env.DATABASE_URL : '',

  cloudinary: {
    cloudName: env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: env.CLOUDINARY_API_KEY || '',
    apiSecret: env.CLOUDINARY_API_SECRET || '',
  },

  // Only these WhatsApp numbers may create listings (country code + number, e.g. 919876543210).
  // Empty = anyone who messages the bot can create listings.
  allowedNumbers: (env.ALLOWED_NUMBERS || '').split(',').map(digits).filter(Boolean),
  adminPassword: env.ADMIN_PASSWORD || '',
  maxPhotos: Number(env.MAX_PHOTOS) || 12,
};

export function checkConfig() {
  const errors = [];
  const warnings = [];
  const c = config;
  if (!['meta', 'twilio'].includes(c.channel)) errors.push(`Unknown WHATSAPP_PROVIDER "${c.channel}" (use meta or twilio)`);
  if (!c.dryRun && c.channel === 'twilio') {
    if (!c.twilio.accountSid) errors.push('TWILIO_ACCOUNT_SID is missing');
    if (!c.twilio.authToken) errors.push('TWILIO_AUTH_TOKEN is missing');
    if (!c.twilio.leadContentSid) warnings.push('TWILIO_LEAD_CONTENT_SID not set: owners outside the 24h window will not get lead alerts');
  }
  if (!c.dryRun && c.channel === 'meta') {
    if (!c.wa.token) errors.push('WHATSAPP_TOKEN is missing');
    if (!c.wa.phoneNumberId) errors.push('WHATSAPP_PHONE_NUMBER_ID is missing');
    if (!c.wa.verifyToken) errors.push('WHATSAPP_VERIFY_TOKEN is missing');
    if (!c.wa.appSecret) warnings.push('WHATSAPP_APP_SECRET not set: webhook signatures are NOT verified');
    if (!c.wa.leadTemplate) warnings.push('LEAD_TEMPLATE_NAME not set: owners outside the 24h window will not get lead alerts');
  }
  if (!c.dryRun) {
    if (!c.databaseUrl) warnings.push('DATABASE_URL not set: data is kept in memory and photos on local disk; both are lost on restart');
    if (c.baseUrl.includes('localhost')) warnings.push('BASE_URL is localhost: links sent on WhatsApp will not open on phones');
  }
  if (c.ai.provider === 'openai' && (!c.ai.openaiKey || !c.ai.openaiModel)) errors.push('AI_PROVIDER=openai needs OPENAI_API_KEY and OPENAI_MODEL');
  if (c.ai.provider === 'anthropic' && !c.ai.anthropicKey) errors.push('AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY');
  if (c.ai.provider === 'cohere' && !c.ai.cohereKey) errors.push('AI_PROVIDER=cohere needs COHERE_API_KEY');
  if (!['openai', 'anthropic', 'cohere', 'mock'].includes(c.ai.provider)) errors.push(`Unknown AI_PROVIDER "${c.ai.provider}"`);
  if (c.ai.provider === 'mock' && !c.dryRun) warnings.push('AI_PROVIDER=mock: listings are built with simple text rules, no AI');
  if (c.telegram.token && !c.telegram.allowedIds.length) warnings.push('TELEGRAM_ALLOWED_IDS not set: anyone who finds the Telegram bot can create listings');
  if (!c.adminPassword) warnings.push('ADMIN_PASSWORD not set: /admin dashboard is disabled');
  return { errors, warnings };
}
