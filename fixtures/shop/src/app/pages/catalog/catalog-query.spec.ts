import { PRODUCTS } from '../../data/products';
import {
  countText,
  draftOf,
  EMPTY_DRAFT,
  type FilterDraft,
  MAX_PRICE_EUROS,
  PAGE_SIZE,
  pageParam,
  paginate,
  paramsOf,
  readCatalogFilter,
  readPage,
  SIZES,
} from './catalog-query';

const draft = (fields: Partial<FilterDraft>): FilterDraft => ({ ...EMPTY_DRAFT, ...fields });

describe('readCatalogFilter', () => {
  it('reads each field of the filter, with the price in whole euros', () => {
    expect(
      readCatalogFilter({ category: 'shoes', size: '42', max: '100', q: ' leather ' }),
    ).toEqual({
      category: 'shoes',
      size: '42',
      maxPriceCents: 10000,
      query: 'leather',
    });
  });

  it('reads no filter from no parameter', () => {
    expect(readCatalogFilter({})).toEqual({});
  });

  it('reads prices up to MAX_PRICE_EUROS, the limit of the price field', () => {
    expect(readCatalogFilter({ max: String(MAX_PRICE_EUROS) })).toEqual({
      maxPriceCents: MAX_PRICE_EUROS * 100,
    });
    expect(readCatalogFilter({ max: String(MAX_PRICE_EUROS + 1) })).toEqual({});
    expect(paramsOf(draft({ max: MAX_PRICE_EUROS }))['max']).toBe(String(MAX_PRICE_EUROS));
  });

  it.each([
    ['an unknown category', { category: 'hats' }],
    ['a category in another case', { category: 'Shoes' }],
    ['an unknown size', { size: '99' }],
    ['a size in another case', { size: 'm' }],
    ['a price with cents', { max: '39.50' }],
    ['a negative price', { max: '-5' }],
    ['a price that is not a number', { max: 'cheap' }],
    ['a price too large to be one', { max: '1234567' }],
    ['a keyword of spaces', { q: '   ' }],
  ])('leaves out %s', (_case, params) => {
    expect(readCatalogFilter(params)).toEqual({});
  });
});

describe('the sizes that the filter offers', () => {
  it('include every size of every product, so that the filter can find each one', () => {
    const sizes = new Set(PRODUCTS.flatMap((product) => product.sizes));

    expect([...sizes].filter((size) => !SIZES.includes(size))).toEqual([]);
  });
});

describe('draftOf and paramsOf', () => {
  it('show the filter in the form, with the price in euros', () => {
    expect(draftOf({ category: 'tops', size: 'M', maxPriceCents: 5000, query: 'linen' })).toEqual({
      category: 'tops',
      size: 'M',
      max: 50,
      q: 'linen',
    });
    expect(EMPTY_DRAFT).toEqual({ category: '', size: '', max: null, q: '' });
  });

  it('give the query parameters of the form, and go back to the first page', () => {
    expect(paramsOf(draft({ category: 'tops', size: 'M', max: 50, q: ' linen ' }))).toEqual({
      category: 'tops',
      size: 'M',
      max: '50',
      q: 'linen',
      page: null,
    });
  });

  it('remove the parameter of each empty or unreadable field', () => {
    const empty = { category: null, size: null, max: null, q: null, page: null };

    expect(paramsOf(EMPTY_DRAFT)).toEqual(empty);
    expect(paramsOf(draft({ category: 'hats', size: '99', max: 39.5, q: '  ' }))).toEqual(empty);
    expect(paramsOf(draft({ max: -1 }))).toEqual(empty);
  });

  it('read back what they wrote', () => {
    const params = paramsOf(draft({ category: 'shoes', size: '42', max: 0, q: 'boots' })) as Record<
      string,
      string
    >;

    expect(readCatalogFilter(params)).toEqual({
      category: 'shoes',
      size: '42',
      maxPriceCents: 0,
      query: 'boots',
    });
  });
});

describe('readPage', () => {
  it('reads a page number', () => {
    expect(readPage('2')).toBe(2);
  });

  it.each([undefined, '', '0', '-1', '1.5', 'x', '02'])('reads %j as the first page', (value) => {
    expect(readPage(value)).toBe(1);
  });
});

describe('paginate', () => {
  const items = Array.from({ length: 16 }, (_, index) => index);

  it(`cuts the list into pages of ${String(PAGE_SIZE)}`, () => {
    expect(paginate(items, 1)).toEqual({ items: items.slice(0, 8), page: 1, pages: 2 });
    expect(paginate(items, 2)).toEqual({ items: items.slice(8), page: 2, pages: 2 });
  });

  it('shows the last page for a page past it', () => {
    expect(paginate(items, 99).page).toBe(2);
  });

  it('gives an empty list one empty page', () => {
    expect(paginate([], 1)).toEqual({ items: [], page: 1, pages: 1 });
  });

  it('counts a last page that is not full', () => {
    expect(paginate(items.slice(0, 9), 2)).toEqual({ items: [8], page: 2, pages: 2 });
  });
});

describe('pageParam', () => {
  it('leaves the first page out of the URL', () => {
    expect(pageParam(1)).toBeNull();
    expect(pageParam(2)).toBe(2);
  });
});

describe('countText', () => {
  it.each([
    [0, 'No products match these filters'],
    [1, '1 product'],
    [6, '6 products'],
    [16, '16 products'],
  ])('says %i as "%s"', (count, text) => {
    expect(countText(count)).toBe(text);
  });
});
