// Find colour bracketing in a cart: the same product (same `group`) in two or more colours.
// Two sizes of one colour is size bracketing — KeepOne says so and does not try to solve it.
export function findBrackets(cart, catalog) {
  const byVariant = new Map();
  for (const p of catalog.products) for (const v of p.variants) byVariant.set(v.id, { product: p, variant: v });
  const groups = new Map();
  for (const line of cart) {
    const hit = byVariant.get(line.variantId);
    if (!hit) continue;
    const g = groups.get(hit.product.id) || { product: hit.product, lines: [] };
    g.lines.push({ ...line, variant: hit.variant });
    groups.set(hit.product.id, g);
  }
  const colour = [], size = [];
  for (const g of groups.values()) {
    const colours = new Set(g.lines.map((l) => l.variant.colour));
    const sizes = new Set(g.lines.map((l) => l.size));
    if (colours.size >= 2) colour.push({ product: g.product, variants: [...new Map(g.lines.map((l) => [l.variant.id, l.variant])).values()], lines: g.lines });
    else if (sizes.size >= 2) size.push({ product: g.product, lines: g.lines });
  }
  return { colour, size };
}

// Remove every other colour of the group from the cart, keep the chosen one.
export function keepOne(cart, catalog, productId, keepVariantId) {
  const product = catalog.products.find((p) => p.id === productId);
  const ids = new Set(product.variants.map((v) => v.id));
  return cart.filter((l) => !ids.has(l.variantId) || l.variantId === keepVariantId);
}
