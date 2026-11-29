// The size guide of each kind of product: what a size means in body or foot measurements, or in
// a belt's length. Invented figures, rounded, as a shop's guide gives them.

import type { Product } from './product';
import { LETTER_SIZES, SHOE_SIZES, WAIST_SIZES } from './product';

/** A table of sizes: one row per size, one column per measurement. */
export interface SizeChart {
  /** What the table measures, for its caption. */
  readonly caption: string;
  /** The heading of each column, the size first. */
  readonly columns: readonly string[];
  /** One row per size, its cells in the order of `columns`, the size first. */
  readonly rows: readonly (readonly string[])[];
}

const TOPS: SizeChart = {
  caption: 'Body measurements, in centimeters',
  columns: ['Size', 'Chest', 'Waist'],
  rows: [
    ['XS', '84', '70'],
    ['S', '90', '76'],
    ['M', '96', '82'],
    ['L', '102', '88'],
    ['XL', '108', '94'],
  ],
};

const SHORTS: SizeChart = {
  caption: 'Body measurements, in centimeters',
  columns: ['Size', 'Waist', 'Hips'],
  rows: [
    ['XS', '70', '88'],
    ['S', '76', '94'],
    ['M', '82', '100'],
    ['L', '88', '106'],
    ['XL', '94', '112'],
  ],
};

const WAIST: SizeChart = {
  caption: 'Waist measurement',
  columns: ['Size', 'Inches', 'Centimeters'],
  rows: [
    ['28', '28', '71'],
    ['30', '30', '76'],
    ['32', '32', '81'],
    ['34', '34', '86'],
    ['36', '36', '91'],
  ],
};

const SHOES: SizeChart = {
  caption: 'Shoe sizes and foot length',
  columns: ['European size', 'UK size', 'Foot length, in centimeters'],
  rows: [
    ['38', '5', '24.0'],
    ['39', '6', '24.7'],
    ['40', '6.5', '25.3'],
    ['41', '7.5', '26.0'],
    ['42', '8', '26.7'],
    ['43', '9', '27.3'],
    ['44', '9.5', '28.0'],
    ['45', '10.5', '28.7'],
  ],
};

const BELTS: SizeChart = {
  caption: 'Waist and belt length, in centimeters',
  columns: ['Size', 'Waist', 'Belt length'],
  rows: [
    ['S', '70 to 80', '95'],
    ['M', '80 to 90', '105'],
    ['L', '90 to 100', '115'],
  ],
};

const isAll = (sizes: readonly string[], kind: readonly string[]) =>
  sizes.length > 0 && sizes.every((size) => kind.includes(size));

/** The guide that fits a product's category and sizes, before its rows are cut. */
function chartOf({ category, sizes }: Pick<Product, 'category' | 'sizes'>): SizeChart | undefined {
  if (isAll(sizes, SHOE_SIZES)) return SHOES;
  if (isAll(sizes, WAIST_SIZES)) return WAIST;
  if (!isAll(sizes, LETTER_SIZES)) return undefined;
  if (category === 'tops') return TOPS;
  if (category === 'bottoms') return SHORTS;
  return BELTS;
}

/**
 * The guide for a product, with the rows of its sizes only, or `undefined` for a product in one
 * size, which needs no guide.
 */
export function sizeChart(product: Pick<Product, 'category' | 'sizes'>): SizeChart | undefined {
  const chart = chartOf(product);
  if (chart === undefined) return undefined;
  return { ...chart, rows: chart.rows.filter((row) => product.sizes.includes(row[0] ?? '')) };
}
