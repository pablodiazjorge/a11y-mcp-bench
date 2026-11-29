import { computed, Injectable, signal } from '@angular/core';
import { ONE_SIZE } from '../data/product';

/** One line of the cart: a product in one size, and how many of it. */
export interface CartLine {
  readonly productId: string;
  readonly name: string;
  readonly size: string;
  readonly quantity: number;
  readonly priceCents: number;
}

/**
 * The cart, in memory: the lines that "Add to cart" adds, gone when the page reloads, since the
 * mock API writes nothing (ADR 0010). The cart page and the cart's dialog, which later changes
 * build, read `lines`.
 */
@Injectable({ providedIn: 'root' })
export class CartStore {
  private readonly items = signal<readonly CartLine[]>([]);
  readonly lines = this.items.asReadonly();
  /** How many items the cart holds, all lines together. */
  readonly count = computed(() => this.items().reduce((sum, line) => sum + line.quantity, 0));

  /** Adds `line`, or adds its quantity to the line of the same product and size. */
  add(line: CartLine): void {
    this.items.update((lines) => {
      const same = lines.findIndex(
        (each) => each.productId === line.productId && each.size === line.size,
      );
      if (same === -1) return [...lines, line];
      return lines.map((each, index) =>
        index === same ? { ...each, quantity: each.quantity + line.quantity } : each,
      );
    });
  }
}

/**
 * What the status region says when `line` is added, such as "Added to the cart: Linen shirt,
 * size M, quantity 2", or "Added to the cart: Wool scarf, quantity 1" for a product in one size.
 * The quantity comes after the name, which then needs no plural.
 */
export function addedText(line: CartLine): string {
  const size = ONE_SIZE.includes(line.size) ? '' : `, size ${line.size}`;
  return `Added to the cart: ${line.name}${size}, quantity ${String(line.quantity)}`;
}
