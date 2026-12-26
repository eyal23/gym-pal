// Open Food Facts lookup (free, public database). Plain lookup: no AI involved.
// Returns { name, barcode, quantity: 100, unit: 'g'|'ml', kcal, protein_g, carbs_g, fat_g, serving } per 100 g/ml,
// or null when the product isn't there or has no calories.
const FIELDS = 'code,product_name,product_name_he,product_name_en,brands,nutriments,serving_size,serving_quantity,quantity';

export const isBarcode = (s) => /^[0-9]{6,14}$/.test(String(s).trim());

const n = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 10) / 10);

export function normalize(product, code) {
  if (!product) return null;
  const nu = product.nutriments || {};
  let kcal = n(nu['energy-kcal_100g']);
  if (kcal === null && nu['energy-kj_100g'] !== undefined) kcal = n(Number(nu['energy-kj_100g']) / 4.184);
  if (kcal === null) return null;
  const name = [product.product_name || product.product_name_en || product.product_name_he, product.brands?.split(',')[0]]
    .filter(Boolean).map((s) => s.trim()).filter((s, i, a) => a.indexOf(s) === i).join(' · ') || `Product ${code}`;
  const liquid = /\bml\b|\bl\b|liter|litre/i.test(`${product.quantity ?? ''} ${product.serving_size ?? ''}`) && !/\bg\b/i.test(product.quantity ?? '');
  return {
    name: name.slice(0, 120),
    barcode: String(code),
    quantity: 100,
    unit: liquid ? 'ml' : 'g',
    kcal,
    protein_g: n(nu.proteins_100g),
    carbs_g: n(nu.carbohydrates_100g),
    fat_g: n(nu.fat_100g),
    serving: product.serving_quantity ? { quantity: n(product.serving_quantity), label: product.serving_size ?? null } : null,
  };
}

export async function lookupOFF(code, fetchFn = fetch) {
  const res = await fetchFn(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Open Food Facts answered ${res.status}`);
  const j = await res.json();
  return j.status === 1 || j.product ? normalize(j.product, code) : null;
}
