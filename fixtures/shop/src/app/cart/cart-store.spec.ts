import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MOCK_MODE, mockApiInterceptor, type MockMode, SAMPLE_CART } from '../data/mock-api';
import type { CartLine } from '../data/product';
import { CartStore, lineName, lineText, MAX_QUANTITY } from './cart-store';

const shirt = (size: string, quantity: number): CartLine => ({
  productId: 'linen-shirt',
  name: 'Linen shirt',
  size,
  quantity,
  priceCents: 3900,
});

/** The cart, behind the mock API in `mode`, once its first lines have come or not. */
async function store(mode: MockMode = 'data'): Promise<CartStore> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([mockApiInterceptor])),
      { provide: MOCK_MODE, useValue: mode },
    ],
  });
  const cart = TestBed.inject(CartStore);
  if (mode === 'loading') TestBed.tick();
  else await TestBed.inject(ApplicationRef).whenStable();
  return cart;
}

describe('CartStore', () => {
  it('starts with the empty cart of the API', async () => {
    const cart = await store();

    expect(cart.status()).toBe('done');
    expect(cart.lines()).toEqual([]);
    expect(cart.count()).toBe(0);
    expect(cart.subtotalCents()).toBe(0);
    expect(cart.lastAdded()).toBeUndefined();
  });

  it('starts with the sample cart in the cart mode, and its last line as the last added', async () => {
    const cart = await store('cart');

    expect(cart.lines()).toEqual(SAMPLE_CART);
    expect(cart.count()).toBe(4);
    expect(cart.subtotalCents()).toBe(3900 + 12900 + 2 * 2500);
    expect(cart.lastAdded()?.productId).toBe('wool-scarf');
  });

  it('says that the cart loads, and that it could not be loaded', async () => {
    expect((await store('loading')).status()).toBe('loading');
    TestBed.resetTestingModule();
    expect((await store('error')).status()).toBe('error');
  });

  it('adds a line, and adds to the line of the same product and size', async () => {
    const cart = await store();

    cart.add(shirt('M', 2));
    cart.add(shirt('L', 1));
    cart.add(shirt('M', 3));

    expect(cart.lines()).toEqual([shirt('M', 5), shirt('L', 1)]);
    expect(cart.count()).toBe(6);
    expect(cart.subtotalCents()).toBe(6 * 3900);
    expect(cart.lastAdded()).toEqual(shirt('M', 5));
  });

  it('takes the last line as the last added once the added line has gone', async () => {
    const cart = await store('cart');
    cart.add(shirt('L', 1));

    cart.remove(shirt('L', 1));

    expect(cart.lastAdded()?.productId).toBe('wool-scarf');
  });

  it(`keeps a line at ${String(MAX_QUANTITY)} items at most`, async () => {
    const cart = await store();

    cart.add(shirt('M', 8));
    cart.add(shirt('M', 5));

    expect(cart.lines()).toEqual([shirt('M', MAX_QUANTITY)]);
  });

  it('empties itself once an order is placed', async () => {
    const cart = await store('cart');

    cart.clear();

    expect(cart.lines()).toEqual([]);
    expect(cart.count()).toBe(0);
  });

  it('changes the quantity of a line, and removes a line', async () => {
    const cart = await store('cart');

    cart.setQuantity({ productId: 'linen-shirt', size: 'M' }, 3);
    cart.remove({ productId: 'leather-boots', size: '42' });

    expect(cart.lines().map((line) => `${line.productId} ${String(line.quantity)}`)).toEqual([
      'linen-shirt 3',
      'wool-scarf 2',
    ]);
  });

  it('sends one read, and no request when the cart changes', async () => {
    const sent: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withInterceptors([
            (request, next) => {
              sent.push(`${request.method} ${request.url}`);
              return next(request);
            },
            mockApiInterceptor,
          ]),
        ),
        { provide: MOCK_MODE, useValue: 'cart' },
      ],
    });
    const cart = TestBed.inject(CartStore);
    await TestBed.inject(ApplicationRef).whenStable();

    cart.add(shirt('S', 1));
    cart.setQuantity(shirt('S', 1), 2);
    cart.remove(shirt('S', 2));
    await TestBed.inject(ApplicationRef).whenStable();

    expect(sent).toEqual(['GET /api/cart']);
  });
});

describe('lineName and lineText', () => {
  it('name a line by its product and size, with no size for a product in one size', () => {
    expect(lineName(shirt('M', 2))).toBe('Linen shirt, size M');
    expect(lineText(shirt('M', 2))).toBe('Linen shirt, size M, quantity 2');
    expect(lineText({ ...shirt('One size', 1), name: 'Wool scarf' })).toBe(
      'Wool scarf, quantity 1',
    );
  });
});
