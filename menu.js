// netlify/functions/menu.js
import fetch from 'node-fetch';
import * as cheerio from 'cheerio';

const STORES = {
  'st-cloud': { label: 'St Cloud', base: 'https://waabigwan.com/kiosk-saint-cloud/category/' },
  'mahnomen': { label: 'Mahnomen', base: 'https://waabigwan.com/kiosk/category/' },
  'moorhead': { label: 'Moorhead', base: 'https://waabigwan.com/kiosk-moorhead/category/' },
};

const CATEGORY_SLUGS = {
  'flower': ['flower','flowers','bud'],
  'pre-rolls': ['prerolls','pre-rolls','pre-roll','preroll','pre-rolls-2'],
  'carts': ['carts','cartridges','vapes','vape-cartridges','vape','cartidges'],
  'edibles': ['edibles','edible','gummies','chocolates','drinks']
};

function parseTHC(text=''){
  const m = String(text).match(/(\d{1,2}(?:\.\d+)?)\s*%/);
  return m ? parseFloat(m[1]) : null;
}
function normalizePrice(text=''){
  // look for $12, $12.00 or "12.00"
  const m = String(text).replace(',', '').match(/\$\s*(\d+(?:\.\d{1,2})?)|(\b\d+(?:\.\d{1,2})?\b)/);
  if(!m) return '';
  const num = parseFloat(m[1] || m[2]);
  if(!isFinite(num)) return '';
  return `$${num.toFixed(2)}`;
}

async function fetchText(url){
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (waabigwan-picker v3.1)' }});
  if (!res.ok) throw new Error(`Fetch failed ${res.status}`);
  return await res.text();
}

function extractItems(html, categoryName, storeLabel){
  const $ = cheerio.load(html);
  const items = [];

  // Candidate blocks/cards
  const blocks = $('article, li.product, .product, .card, .wc-block-grid__product, .mdc-card, .jet-woo-products__item, .grid__item');

  blocks.each((_, el) => {
    const root = $(el);
    const name = root.find('h3,h2,.woocommerce-loop-product__title,.product-title,.entry-title,.title').first().text().trim()
               || root.find('a[title]').attr('title') || '';

    // price hunt
    let price = root.find('.price .amount, .woocommerce-Price-amount, .price, .product-price').first().text().trim();
    if(!price) price = normalizePrice(root.text());

    // description hunt
    const desc = root.find('.product-description, .woocommerce-product-details__short-description, .description, p').first().text().trim();

    if (name && price){
      const thc = parseTHC(root.text());
      items.push({ name, desc, price: normalizePrice(price), form: categoryName, thc, store: storeLabel });
    }
  });

  // de-dup
  const uniq = new Map();
  for(const it of items){
    const key = `${it.name}|${it.form}|${it.price}`.toLowerCase();
    if(!uniq.has(key)) uniq.set(key, it);
  }
  return Array.from(uniq.values());
}

export async function handler(event){
  try{
    const { store='st-cloud', category='flower' } = event.queryStringParameters || {};
    const s = STORES[store];
    if (!s) return { statusCode: 400, body: JSON.stringify({ error: 'Unknown store' }) };

    const slugs = CATEGORY_SLUGS[category] || CATEGORY_SLUGS['flower'];
    const tried = [];
    let items = [];
    for(const slug of slugs){
      const url = `${s.base}${slug}/`;
      tried.push(url);
      try{
        const html = await fetchText(url);
        const got = extractItems(html, category, s.label);
        if(got.length) { items = got; break; }
      }catch(e){
        // continue trying next slug
      }
    }

    if (!items.length) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify([{
          name: 'No items found',
          desc: 'Tried: ' + tried.join(' | '),
          price: '',
          form: category,
          store: s.label
        }])
      };
    }

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=1800, s-maxage=3600, stale-while-revalidate=600'
      },
      body: JSON.stringify(items)
    };
  }catch(err){
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
}
