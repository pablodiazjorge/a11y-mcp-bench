// The shop's data model, as the mock API serves it.

/** The categories of the catalog, in the order that the catalog lists them. */
export const CATEGORIES = ['tops', 'bottoms', 'shoes', 'accessories'] as const;

export type Category = (typeof CATEGORIES)[number];

/** The name of each category, as the shop shows it. */
export const CATEGORY_NAMES: Readonly<Record<Category, string>> = {
  tops: 'Tops',
  bottoms: 'Bottoms',
  shoes: 'Shoes',
  accessories: 'Accessories',
};

/** Sizes by letter, for tops, shorts and belts, smallest first. */
export const LETTER_SIZES: readonly string[] = ['XS', 'S', 'M', 'L', 'XL'];
/** Waist sizes in inches, for trousers and jeans. */
export const WAIST_SIZES: readonly string[] = ['28', '30', '32', '34', '36'];
/** European shoe sizes. */
export const SHOE_SIZES: readonly string[] = ['38', '39', '40', '41', '42', '43', '44', '45'];
/** The one size of a scarf, a bag or a hat. */
export const ONE_SIZE: readonly string[] = ['One size'];

/** A picture of a product, with the text that stands for it. */
export interface ProductImage {
  /** A path on the app's own server, under `/images/`. */
  readonly src: string;
  readonly alt: string;
}

export interface Product {
  /** A short, stable slug, as in `/product/linen-shirt`. */
  readonly id: string;
  readonly name: string;
  readonly category: Category;
  /** The price in cents of the shop's one currency, `CURRENCY`. */
  readonly priceCents: number;
  /** The sizes that the product comes in, smallest first; one entry for a single size. */
  readonly sizes: readonly string[];
  readonly description: string;
  readonly images: readonly ProductImage[];
}

/** What the catalog can narrow the list by; every field is optional. */
export interface ProductFilter {
  readonly category?: Category;
  readonly size?: string;
  /** The highest price to show, in cents. */
  readonly maxPriceCents?: number;
  /** Words to find in a product's name or description. */
  readonly query?: string;
}

/** The shop's one currency. */
export const CURRENCY = 'EUR';

/** One line of the cart: a product in one size, and how many of it. */
export interface CartLine {
  readonly productId: string;
  readonly name: string;
  readonly size: string;
  readonly quantity: number;
  /** The price of one item, in cents. */
  readonly priceCents: number;
}
