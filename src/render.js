// HTML pages: the public listing page, the home page, and the admin CRM.
import { config } from './config.js';
import { sized } from './storage.js';
import { formatPrice, ordinal } from './parse.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const listingUrl = (slug) => `${config.baseUrl}/p/${slug}`;

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#101828;background:#f6f7f9;line-height:1.5}
a{color:inherit}
.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
`;

function page(title, body, { head = '', css = '' } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${head}<style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}

const LISTING_CSS = `
.nav{background:#fff;border-bottom:1px solid #e4e7ec}
.nav .wrap{display:flex;gap:12px;justify-content:space-between;align-items:center;height:64px;font-weight:700}
.badge{font-size:13px;font-weight:600;color:#0b5f55;background:#e3f6f1;padding:6px 12px;border-radius:20px}
.draft{background:#fef3c7;color:#92400e;text-align:center;padding:10px;font-weight:600;font-size:15px}
.hero{position:relative;height:min(62vh,560px);background:#ddd center/cover no-repeat}
.hero:after{content:"";position:absolute;inset:0;background:linear-gradient(to top,rgba(5,12,28,.85),rgba(5,12,28,.05) 60%)}
.hero .txt{position:absolute;left:0;right:0;bottom:32px;z-index:1;color:#fff}
.tag{display:inline-block;font-size:13px;font-weight:700;letter-spacing:.04em;background:#22c55e;color:#04210f;padding:5px 10px;border-radius:6px}
.hero h1{font-size:clamp(30px,5vw,52px);line-height:1.1;margin-top:12px;letter-spacing:-.01em}
.hero .pr{font-size:clamp(26px,4vw,38px);font-weight:800;color:#86efac;margin-top:4px}
.hero .loc{font-size:18px;color:#dbe4f3;margin-top:4px}
.specs{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin:28px 0}
.specs div{background:#fff;border:1px solid #e4e7ec;border-radius:14px;padding:16px 18px;color:#5b6b85;font-size:15px}
.specs b{display:block;font-size:26px;color:#101828}
h2{font-size:24px;margin:34px 0 14px}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.gal figure{position:relative;border-radius:12px;overflow:hidden;background:#ddd;aspect-ratio:4/3}
.gal img{width:100%;height:100%;object-fit:cover;display:block}
.gal figcaption{position:absolute;left:10px;bottom:10px;background:rgba(255,255,255,.94);font-size:13px;font-weight:700;padding:4px 9px;border-radius:7px}
.cols{display:grid;grid-template-columns:1.4fr 1fr;gap:32px}
@media(max-width:760px){.cols{grid-template-columns:1fr}.badge{display:none}}
.about{font-size:18px;color:#344054}
.chips span{display:inline-block;font-size:15px;font-weight:600;background:#fff;border:1px solid #e4e7ec;padding:8px 13px;border-radius:20px;margin:0 8px 10px 0}
.map{width:100%;height:300px;border:0;border-radius:14px;background:#e8f0e3}
.enq{background:#fff;border:1px solid #e4e7ec;border-radius:16px;padding:24px;margin:34px 0 120px}
.enq label{display:block;font-size:14px;font-weight:600;margin:12px 0 6px}
.enq input,.enq textarea{width:100%;font:inherit;font-size:16px;padding:12px 14px;border:1px solid #d0d5dd;border-radius:10px}
.enq button,.cta{display:inline-block;background:#16a34a;color:#fff;font:inherit;font-size:18px;font-weight:800;padding:14px 26px;border:0;border-radius:12px;cursor:pointer;text-decoration:none}
.ok{background:#dcfce7;color:#14532d;border-radius:10px;padding:14px;font-weight:600;margin-bottom:8px}
.err{background:#fee2e2;color:#7f1d1d;border-radius:10px;padding:14px;font-weight:600;margin-bottom:8px}
.sticky{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #e4e7ec;z-index:5}
.sticky .wrap{display:flex;justify-content:space-between;align-items:center;height:80px}
.sticky .p{font-size:24px;font-weight:800}.sticky small{display:block;font-size:12px;color:#667085;font-weight:600}
.hp{position:absolute;left:-9999px}
`;

export function listingPage(l, { preview = false, notice = '' } = {}) {
  const photos = l.photos || [];
  const hero = photos[l.heroIndex] || photos[0];
  const price = formatPrice(l.price, l.listingType);
  const where = [l.locality, l.city].filter(Boolean).join(', ');
  const specs = [
    l.bhk && [l.bhk, 'Bedrooms'], l.bathrooms && [l.bathrooms, 'Bathrooms'],
    l.areaSqft && [Number(l.areaSqft).toLocaleString('en-IN'), 'sq.ft'],
    l.floor != null && [l.floor === 0 ? 'Ground' : ordinal(l.floor), `Floor${l.totalFloors ? ` of ${l.totalFloors}` : ''}`],
    l.facing && [l.facing, 'Facing'], l.furnishing && [l.furnishing, 'Furnishing'],
    l.parking != null && [l.parking ? 'Yes' : 'No', 'Car parking'],
  ].filter(Boolean);
  const amenities = [...(l.amenities || [])];
  if (l.parking && !amenities.some((a) => /parking/i.test(a))) amenities.push('Car parking');
  const mapQ = l.location ? `${l.location.lat},${l.location.lng}` : where;
  const subLine = [where, l.floor != null ? `${l.floor === 0 ? 'Ground' : ordinal(l.floor)} floor` : '', l.facing ? `${l.facing} facing` : ''].filter(Boolean).join(' · ');
  const tag = `${l.listingType === 'Rent' ? 'FOR RENT' : 'FOR SALE'}${l.propertyType ? ` · ${l.propertyType.toUpperCase()}` : ''}`;
  const head = `
<meta property="og:title" content="${esc(`${l.title} · ${price}`)}">
<meta property="og:description" content="${esc((l.description || '').slice(0, 180))}">
${hero ? `<meta property="og:image" content="${esc(sized(hero.url, 1200))}">` : ''}
<meta property="og:type" content="website">${preview ? '<meta name="robots" content="noindex">' : ''}`;

  const body = `
${preview ? '<div class="draft">Preview — not published yet. Reply OK on WhatsApp to publish.</div>' : ''}
<div class="nav"><div class="wrap"><span>${esc(l.bhk ? `${l.bhk}BHK · ` : '')}${esc(l.locality || config.brandName)}</span><span class="badge">Listed by owner via WhatsApp</span></div></div>
<div class="hero" style="background-image:url('${esc(hero ? sized(hero.url, 1800) : '')}')">
  <div class="txt"><div class="wrap"><span class="tag">${esc(tag)}</span><h1>${esc(l.title)}</h1><div class="pr">${esc(price)}</div><div class="loc">${esc(subLine)}</div></div></div>
</div>
<div class="wrap">
  ${specs.length ? `<div class="specs">${specs.map(([v, k]) => `<div><b>${esc(v)}</b>${esc(k)}</div>`).join('')}</div>` : ''}
  ${photos.length > 1 ? `<h2>Gallery</h2><div class="gal">${photos.map((p) => `<figure><a href="${esc(sized(p.url, 2000))}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(sized(p.url, 800))}" alt="${esc(p.caption || p.room)}"></a>${p.room && p.room !== 'Other' ? `<figcaption>${esc(p.room)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
  <div class="cols">
    <div><h2>About this home</h2><p class="about">${esc(l.description)}</p></div>
    ${amenities.length ? `<div><h2>Amenities</h2><div class="chips">${amenities.map((a) => `<span>${esc(a)}</span>`).join('')}</div></div>` : '<div></div>'}
  </div>
  ${mapQ ? `<h2>Location</h2><iframe class="map" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${encodeURIComponent(mapQ)}&z=14&output=embed"></iframe>` : ''}
  <form class="enq" id="enquire" method="post" action="/p/${esc(l.slug)}/enquire">
    <h2 style="margin-top:0">Interested? Send an enquiry</h2>
    ${notice === 'sent' ? '<div class="ok">Thanks! The owner has been notified and will contact you soon.</div>' : ''}
    ${notice === 'error' ? '<div class="err">Please enter your name and a valid phone number.</div>' : ''}
    ${notice === 'limit' ? '<div class="err">Too many enquiries from this device. Please try again later.</div>' : ''}
    <label for="n">Your name</label><input id="n" name="name" required maxlength="80" autocomplete="name">
    <label for="ph">Phone (WhatsApp)</label><input id="ph" name="phone" required inputmode="tel" maxlength="20" placeholder="+91 98765 43210" autocomplete="tel">
    <label for="m">Message</label><textarea id="m" name="message" rows="3" maxlength="500">Hi, I'm interested in this property. When can I visit?</textarea>
    <input class="hp" name="website" tabindex="-1" autocomplete="off">
    <div style="margin-top:16px"><button type="submit">Send enquiry</button></div>
  </form>
</div>
<div class="sticky"><div class="wrap"><div class="p"><small>${l.listingType === 'Rent' ? 'Monthly rent' : 'Asking price'}</small>${esc(price)}</div><a class="cta" href="#enquire">Enquire now</a></div></div>`;
  return page(`${l.title} · ${price}`, body, { head, css: LISTING_CSS });
}

export function homePage(listings) {
  const cards = listings.map((l) => {
    const hero = (l.photos || [])[l.heroIndex] || (l.photos || [])[0];
    return `<a class="card" href="/p/${esc(l.slug)}"><div class="im" style="background-image:url('${esc(hero ? sized(hero.url, 600) : '')}')"></div><div class="tx"><b>${esc(l.title)}</b><span>${esc(formatPrice(l.price, l.listingType))}</span></div></a>`;
  }).join('');
  const css = `header{background:#0b5f55;color:#fff;padding:48px 0}header h1{font-size:34px}header p{opacity:.85;margin-top:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;margin:28px 0}
.card{background:#fff;border:1px solid #e4e7ec;border-radius:14px;overflow:hidden;text-decoration:none}.card .im{height:170px;background:#ddd center/cover}
.card .tx{padding:14px}.card b{display:block}.card span{color:#16a34a;font-weight:800}`;
  return page(config.brandName, `<header><div class="wrap"><h1>${esc(config.brandName)}</h1><p>Homes listed by their owners — straight from WhatsApp.</p></div></header>
<div class="wrap">${cards ? `<div class="grid">${cards}</div>` : '<p style="margin:28px 0">No live listings yet.</p>'}</div>`, { css });
}

export function adminPage(listings, leads) {
  const counts = leads.reduce((m, l) => ((m[l.slug] = (m[l.slug] || 0) + 1), m), {});
  const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const css = `body{background:#0b1220;color:#e5e9f2}h1{font-size:26px;margin:28px 0 6px}h2{font-size:19px;margin:30px 0 10px}
table{width:100%;border-collapse:collapse;background:#111b30;border-radius:12px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:11px 13px;border-bottom:1px solid #1e2b47;vertical-align:top}th{color:#8ea0c2;font-size:12px;text-transform:uppercase;letter-spacing:.06em}
.st{font-size:12px;font-weight:700;padding:3px 9px;border-radius:10px}.published{background:#063d22;color:#86efac}.draft{background:#3a2a07;color:#fde68a}
a{color:#7dd3fc}.muted{color:#8ea0c2}`;
  const rows = listings.map((l) => `<tr><td><a href="/p/${esc(l.slug)}" target="_blank">${esc(l.title)}</a><div class="muted">${esc(l.slug)}</div></td>
<td><span class="st ${esc(l.status)}">${esc(l.status)}</span></td><td>${esc(formatPrice(l.price, l.listingType))}</td>
<td>+${esc(l.ownerPhone)}<div class="muted">${esc(l.ownerName || '')}</div></td><td><b>${counts[l.slug] || 0}</b></td><td class="muted">${esc(fmt(l.createdAt))}</td></tr>`).join('');
  const leadRows = leads.slice(0, 200).map((d) => `<tr><td class="muted">${esc(fmt(d.createdAt))}</td><td><a href="/p/${esc(d.slug)}" target="_blank">${esc(d.slug)}</a></td>
<td>${esc(d.name)}</td><td><a href="https://wa.me/${esc(d.phone)}" target="_blank">+${esc(d.phone)}</a></td><td>${esc(d.message)}</td><td class="muted">${esc(d.notified)}</td></tr>`).join('');
  return page(`Admin · ${config.brandName}`, `<div class="wrap">
<h1>${esc(config.brandName)} — CRM</h1><p class="muted">${listings.length} listings · ${leads.length} leads</p>
<h2>Listings</h2><table><tr><th>Listing</th><th>Status</th><th>Price</th><th>Owner</th><th>Leads</th><th>Created</th></tr>${rows || '<tr><td colspan="6">None yet</td></tr>'}</table>
<h2>Leads</h2><table><tr><th>When</th><th>Listing</th><th>Name</th><th>Phone</th><th>Message</th><th>Owner alert</th></tr>${leadRows || '<tr><td colspan="6">None yet</td></tr>'}</table>
<p style="margin:30px 0" class="muted">Data from ${esc(config.databaseUrl ? 'Postgres (Supabase)' : 'memory (not saved)')}.</p></div>`, { css });
}

export const notFoundPage = () => page('Not found', '<div class="wrap" style="padding:80px 20px"><h1>Listing not found</h1><p>It may have been removed.</p></div>');
