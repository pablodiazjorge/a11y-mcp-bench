import { TestBed } from '@angular/core/testing';
import { addedText, type CartLine, CartStore } from './cart-store';

const shirt = (size: string, quantity: number): CartLine => ({
  productId: 'linen-shirt',
  name: 'Linen shirt',
  size,
  quantity,
  priceCents: 3900,
});

describe('CartStore', () => {
  it('starts empty', () => {
    const cart = TestBed.inject(CartStore);

    expect(cart.lines()).toEqual([]);
    expect(cart.count()).toBe(0);
  });

  it('adds a line, and counts its items', () => {
    const cart = TestBed.inject(CartStore);

    cart.add(shirt('M', 2));

    expect(cart.lines()).toEqual([shirt('M', 2)]);
    expect(cart.count()).toBe(2);
  });

  it('adds to the line of the same product and size, and keeps other sizes apart', () => {
    const cart = TestBed.inject(CartStore);

    cart.add(shirt('M', 2));
    cart.add(shirt('L', 1));
    cart.add(shirt('M', 3));

    expect(cart.lines()).toEqual([shirt('M', 5), shirt('L', 1)]);
    expect(cart.count()).toBe(6);
  });
});

describe('addedText', () => {
  it('names the quantity, the product and its size', () => {
    expect(addedText(shirt('M', 1))).toBe('Added to the cart: Linen shirt, size M, quantity 1');
  });

  it('leaves out the size of a product in one size', () => {
    const scarf = { ...shirt('One size', 1), productId: 'wool-scarf', name: 'Wool scarf' };

    expect(addedText(scarf)).toBe('Added to the cart: Wool scarf, quantity 1');
  });
});
