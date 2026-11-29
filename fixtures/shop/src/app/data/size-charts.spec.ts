import type { Product } from './product';
import { PRODUCTS } from './products';
import { sizeChart } from './size-charts';

const product = (id: string): Product => {
  const found = PRODUCTS.find((each) => each.id === id);
  if (found === undefined) throw new Error(`no product ${id}`);
  return found;
};

describe('sizeChart', () => {
  it.each([
    ['linen-shirt', ['Size', 'Chest', 'Waist'], ['XS', 'S', 'M', 'L', 'XL']],
    ['drawstring-shorts', ['Size', 'Waist', 'Hips'], ['XS', 'S', 'M', 'L', 'XL']],
    ['chino-trousers', ['Size', 'Inches', 'Centimeters'], ['28', '30', '32', '34', '36']],
    [
      'leather-boots',
      ['European size', 'UK size', 'Foot length, in centimeters'],
      ['38', '39', '40', '41', '42', '43', '44', '45'],
    ],
    ['leather-belt', ['Size', 'Waist', 'Belt length'], ['S', 'M', 'L']],
  ])('gives %s its guide, with a row for each of its sizes', (id, columns, rows) => {
    const chart = sizeChart(product(id));

    expect(chart?.columns).toEqual(columns);
    expect(chart?.rows.map((row) => row[0])).toEqual(rows);
    for (const row of chart?.rows ?? []) expect(row).toHaveLength(columns.length);
  });

  it('gives a product in one size no guide', () => {
    expect(sizeChart(product('wool-scarf'))).toBeUndefined();
  });

  it('has a guide for every product in more than one size', () => {
    const without = PRODUCTS.filter((each) => each.sizes.length > 1)
      .filter((each) => sizeChart(each)?.rows.length !== each.sizes.length)
      .map((each) => each.id);

    expect(without).toEqual([]);
  });
});
