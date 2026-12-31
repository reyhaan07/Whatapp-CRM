// Data layer. Same interface for Postgres/Supabase (production) and an in-memory store (dev / simulator).
import { config } from './config.js';

const clone = (x) => (x == null ? x : structuredClone(x));
const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));

function memoryStore() {
  const sessions = new Map();
  const listings = new Map();
  const leads = [];
  const processed = new Map();
  const contacts = new Map();
  return {
    kind: 'memory',
    async ping() { return true; },
    async getSession(phone) { return clone(sessions.get(phone)) || null; },
    async saveSession(s) { sessions.set(s.phone, clone({ ...s, updatedAt: new Date().toISOString() })); },
    async markProcessed(id) {
      if (processed.has(id)) return false;
      processed.set(id, Date.now());
      if (processed.size > 5000) processed.delete(processed.keys().next().value);
      return true;
    },
    async touchContact(phone, name) { contacts.set(phone, { phone, name, lastInboundAt: Date.now() }); },
    async getContact(phone) { return clone(contacts.get(phone)) || null; },
    async createListing(l) { listings.set(l.slug, clone(l)); return clone(l); },
    async getListing(slug) { return clone(listings.get(slug)) || null; },
    async updateListing(slug, patch) {
      const cur = listings.get(slug);
      if (!cur) return null;
      const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
      listings.set(slug, next);
      return clone(next);
    },
    async listListings(filter = {}) {
      return [...listings.values()].filter((l) => Object.entries(filter).every(([k, v]) => l[k] === v)).sort(byNewest).map(clone);
    },
    async addLead(lead) { leads.push(clone(lead)); },
    async listLeads(filter = {}) {
      return leads.filter((l) => Object.entries(filter).every(([k, v]) => (Array.isArray(v) ? v.includes(l[k]) : l[k] === v))).sort(byNewest).map(clone);
    },
  };
}

// Postgres (Supabase). Rows keep the app object in a jsonb "data" column; see db/schema.sql.
// Opens a connection pool and checks it with one query. Shared by the app store and the one-time migration.
export async function openPool(databaseUrl) {
  const { default: pg } = await import('pg');
  const connect = async (urlString) => {
    const url = new URL(urlString);
    url.searchParams.delete('sslmode'); // TLS is configured below
    url.searchParams.delete('channel_binding'); // Neon adds it; TLS below already protects the connection
    const local = ['localhost', '127.0.0.1'].includes(url.hostname) || url.searchParams.has('host');
    const p = new pg.Pool({
      connectionString: url.toString(),
      // Managed Postgres (Supabase, Neon) uses its own certificate chain; traffic is still encrypted.
      ssl: local ? false : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
    });
    try { await p.query('select 1'); return p; } catch (e) { await p.end().catch(() => {}); throw e; }
  };
  try {
    return await connect(databaseUrl);
  } catch (e) {
    // Supabase's pooler lives on aws-0-<region> or aws-1-<region> depending on the project.
    // The wrong one answers "Tenant or user not found", so try the other.
    const host = new URL(databaseUrl).hostname;
    if (!/tenant or user not found/i.test(e.message) || !/^aws-[01]-/.test(host)) throw e;
    const other = host.replace(/^aws-([01])-/, (m, d) => `aws-${d === '0' ? 1 : 0}-`);
    console.warn(`[db] ${host} does not know this project, trying ${other}`);
    return connect(databaseUrl.replace(host, other));
  }
}

// Postgres (Neon or Supabase). Rows keep the app object in a jsonb "data" column; see db/schema.sql.
async function postgresStore(databaseUrl) {
  const pool = await openPool(databaseUrl);
  pool.on('error', (e) => console.error('[db] idle client error', e.message));
  const q = async (text, params) => (await pool.query(text, params)).rows;
  const json = (o) => JSON.stringify(o);

  return {
    kind: 'postgres',
    pool,
    host: new URL(databaseUrl).hostname,
    async ping() { await q('select 1'); return true; },
    async getSession(phone) { return (await q('select data from sessions where phone = $1', [phone]))[0]?.data || null; },
    async saveSession(s) {
      await q(`insert into sessions (phone, data, updated_at) values ($1, $2::jsonb, now())
               on conflict (phone) do update set data = excluded.data, updated_at = now()`, [s.phone, json({ ...s, updatedAt: new Date().toISOString() })]);
    },
    async markProcessed(id) {
      const rows = await q('insert into processed_messages (id) values ($1) on conflict do nothing returning id', [id]);
      if (Math.random() < 0.02) q("delete from processed_messages where created_at < now() - interval '7 days'").catch(() => {});
      return rows.length > 0;
    },
    async touchContact(phone, name) {
      await q(`insert into contacts (phone, name, last_inbound_at) values ($1, $2, now())
               on conflict (phone) do update set name = coalesce(excluded.name, contacts.name), last_inbound_at = now()`, [phone, name || null]);
    },
    async getContact(phone) {
      const r = (await q('select phone, name, extract(epoch from last_inbound_at) * 1000 as ms from contacts where phone = $1', [phone]))[0];
      return r ? { phone: r.phone, name: r.name, lastInboundAt: Number(r.ms) } : null;
    },
    async createListing(l) {
      await q('insert into listings (slug, owner_phone, status, data, created_at) values ($1, $2, $3, $4::jsonb, $5)',
        [l.slug, l.ownerPhone, l.status, json(l), l.createdAt || new Date().toISOString()]);
      return l;
    },
    async getListing(slug) { return (await q('select data from listings where slug = $1', [slug]))[0]?.data || null; },
    async updateListing(slug, patch) {
      const p = { ...patch, updatedAt: new Date().toISOString() };
      const rows = await q(`update listings set data = data || $2::jsonb, status = coalesce($2::jsonb ->> 'status', status), updated_at = now()
                            where slug = $1 returning data`, [slug, json(p)]);
      return rows[0]?.data || null;
    },
    async listListings(filter = {}) {
      const where = [];
      const params = [];
      if (filter.ownerPhone) { params.push(filter.ownerPhone); where.push(`owner_phone = $${params.length}`); }
      if (filter.status) { params.push(filter.status); where.push(`status = $${params.length}`); }
      return (await q(`select data from listings ${where.length ? `where ${where.join(' and ')}` : ''} order by created_at desc limit 500`, params)).map((r) => r.data);
    },
    async addLead(lead) {
      await q('insert into leads (id, slug, data, created_at) values ($1, $2, $3::jsonb, $4)', [lead.id, lead.slug, json(lead), lead.createdAt]);
    },
    async listLeads(filter = {}) {
      if (filter.slug !== undefined) {
        const slugs = Array.isArray(filter.slug) ? filter.slug : [filter.slug];
        return (await q('select data from leads where slug = any($1::text[]) order by created_at desc limit 500', [slugs])).map((r) => r.data);
      }
      return (await q('select data from leads order by created_at desc limit 500')).map((r) => r.data);
    },
    // Photos live in the database too (bytea), so there is no separate storage account to set up.
    async putPhoto(buffer, mime) {
      return (await q('insert into photos (mime, size, bytes) values ($1, $2, $3) returning id', [mime, buffer.length, buffer]))[0].id;
    },
    async getPhoto(id) {
      const r = (await q('select mime, bytes from photos where id = $1', [id]))[0];
      return r ? { mime: r.mime, buffer: r.bytes } : null;
    },
  };
}

export let store;
export async function initStore() {
  store = config.databaseUrl ? await postgresStore(config.databaseUrl) : memoryStore();
  return store;
}
