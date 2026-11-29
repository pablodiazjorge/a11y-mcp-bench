// The state of the catalog in the page's URL, as query parameters: the filter, such as
// `/catalog?category=shoes&max=100&q=leather`, and the page, such as `?page=2`. Every state of
// the catalog then has a URL that an audit can load (ADR 0010). Plain functions, so that the tests
// reach each rule without a page.

import type { Params } from '@angular/router';
import {
  CATEGORIES,
  type Category,
  LETTER_SIZES,
  ONE_SIZE,
  type ProductFilter,
  SHOE_SIZES,
  WAIST_SIZES,
} from '../../data/product';

/** Products on one page of the catalog: the 16 products of the shop fill two pages. */
export const PAGE_SIZE = 8;

/** Every size that the filter offers. */
export const SIZES: readonly string[] = [
  ...LETTER_SIZES,
  ...WAIST_SIZES,
  ...SHOE_SIZES,
  ...ONE_SIZE,
];

/**
 * The filter's query parameters as the page's URL carries them, each a string or absent: `max`
 * is the highest price in whole euros, and `q` the keyword.
 */
export interface FilterParams {
  readonly category?: string | undefined;
  readonly size?: string | undefined;
  readonly max?: string | undefined;
  readonly q?: string | undefined;
}

/** What the filter form holds: one value per control, with an empty value for "any". */
export interface FilterDraft {
  readonly category: string;
  readonly size: string;
  /** The highest price in euros, or `null` for none, as a number field gives it. */
  readonly max: number | null;
  readonly q: string;
}

const isCategory = (value: string | undefined): value is Category =>
  (CATEGORIES as readonly (string | undefined)[]).includes(value);

const isSize = (value: string | undefined): value is string =>
  value !== undefined && SIZES.includes(value);

/**
 * The highest price that the filter takes, in euros: six digits, the most that the URL reads, so
 * that the price in cents stays a safe integer. The price field has it as its `max`.
 */
export const MAX_PRICE_EUROS = 999_999;

const WHOLE_EUROS = /^\d{1,6}$/;

/**
 * Reads the filter from the page's URL. A parameter that it cannot read, such as an unknown
 * category or a price that is not a whole number of euros, counts as absent.
 */
export function readCatalogFilter(params: FilterParams): ProductFilter {
  const { category, size, max } = params;
  const query = params.q?.trim() ?? '';
  return {
    ...(isCategory(category) ? { category } : {}),
    ...(isSize(size) ? { size } : {}),
    ...(max !== undefined && WHOLE_EUROS.test(max) ? { maxPriceCents: Number(max) * 100 } : {}),
    ...(query === '' ? {} : { query }),
  };
}

/** The form's values for `filter`. */
export function draftOf(filter: ProductFilter): FilterDraft {
  return {
    category: filter.category ?? '',
    size: filter.size ?? '',
    max: filter.maxPriceCents === undefined ? null : filter.maxPriceCents / 100,
    q: filter.query ?? '',
  };
}

/** The form with no filter. */
export const EMPTY_DRAFT: FilterDraft = draftOf({});

/**
 * The query parameters that apply the form's values. A `null` removes its parameter, and the page
 * goes back to the first, since the old page number may not exist in the new results. The router
 * merges them into the URL, so every other parameter stays as it is.
 */
export function paramsOf(draft: FilterDraft): Params {
  const q = draft.q.trim();
  const { max } = draft;
  return {
    category: isCategory(draft.category) ? draft.category : null,
    size: isSize(draft.size) ? draft.size : null,
    max: max !== null && WHOLE_EUROS.test(String(max)) ? String(max) : null,
    q: q === '' ? null : q,
    page: null,
  };
}

/** Reads the page's number from the URL; anything but a whole number from 1 gives the first page. */
export function readPage(value: string | undefined): number {
  return value !== undefined && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 1;
}

/** One page of a list, with its number and the number of pages. */
export interface ListPage<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pages: number;
}

/** Page `page` of `items`. A page past the last shows the last, and an empty list has one page. */
export function paginate<T>(items: readonly T[], page: number, size = PAGE_SIZE): ListPage<T> {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, page), pages);
  return { items: items.slice((current - 1) * size, current * size), page: current, pages };
}

/** The query parameter of page `page`: none for the first, whose URL is the catalog's own. */
export function pageParam(page: number): number | null {
  return page === 1 ? null : page;
}

/** What the catalog says of its results, such as "6 products" or "1 product". */
export function countText(count: number): string {
  if (count === 0) return 'No products match these filters';
  return count === 1 ? '1 product' : `${String(count)} products`;
}
