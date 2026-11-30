import { computed, Injectable, linkedSignal, signal } from '@angular/core';
import { cartResource } from '../data/cart-api';
import { type CartLine, ONE_SIZE } from '../data/product';
import type { LoadStatus } from '../shared/load-state';

/** The most of one line that the cart holds, and that one "Add to cart" takes. */
export const MAX_QUANTITY = 10;

/** The error of a quantity out of bounds, on the product page and in the cart. */
export const QUANTITY_ERROR = `Enter a whole number from 1 to ${String(MAX_QUANTITY)}.`;

/** The text that names a line, such as "Linen shirt, size M", or "Wool scarf" in one size. */
export function lineName(line: Pick<CartLine, 'name' | 'size'>): string {
  return ONE_SIZE.includes(line.size) ? line.name : `${line.name}, size ${line.size}`;
}

/** A line's name and quantity, such as "Linen shirt, size M, quantity 2". */
export function lineText(line: CartLine): string {
  return `${lineName(line)}, quantity ${String(line.quantity)}`;
}

/** Whether two lines are of the same product in the same size. */
export const sameLine = (a: CartLine, b: Pick<CartLine, 'productId' | 'size'>) =>
  a.productId === b.productId && a.size === b.size;

/**
 * The cart. Its first lines come from the API when the app first asks for the cart, an empty
 * cart unless the mock API holds a sample one. After that, it lives in memory: adding, changing
 * and removing lines send nothing, since an audit loads a page twice and a write would arrive
 * twice (ADR 0010). A reload starts again from the API.
 */
@Injectable({ providedIn: 'root' })
export class CartStore {
  private readonly loaded = cartResource();
  private readonly items = linkedSignal<readonly CartLine[]>(() =>
    this.loaded.hasValue() ? this.loaded.value() : [],
  );
  private readonly added = signal<CartLine | undefined>(undefined);

  readonly lines = this.items.asReadonly();
  /** Where the cart's first lines stand: loading, failed, or done. */
  readonly status = computed<LoadStatus>(() => {
    if (this.loaded.hasValue()) return 'done';
    return this.loaded.error() === undefined ? 'loading' : 'error';
  });
  /** How many items the cart holds, all lines together. */
  readonly count = computed(() => this.items().reduce((sum, line) => sum + line.quantity, 0));
  /** The price of every item, in cents. */
  readonly subtotalCents = computed(() =>
    this.items().reduce((sum, line) => sum + line.priceCents * line.quantity, 0),
  );
  /**
   * The line that the last "Add to cart" added or grew, with the cart's quantity of it. When the
   * app started on the cart's dialog, or that line has gone since, the cart's last line; none in
   * an empty cart.
   */
  readonly lastAdded = computed(() => {
    const added = this.added();
    const lines = this.items();
    const found = added === undefined ? undefined : lines.find((line) => sameLine(line, added));
    return found ?? lines.at(-1);
  });

  /** Loads the cart's first lines again, after an error. */
  reload(): void {
    this.loaded.reload();
  }

  /**
   * Adds `line`, or adds its quantity to the line of the same product and size, up to
   * `MAX_QUANTITY`.
   */
  add(line: CartLine): void {
    this.items.update((lines) => {
      if (!lines.some((each) => sameLine(each, line))) return [...lines, line];
      return lines.map((each) =>
        sameLine(each, line)
          ? { ...each, quantity: Math.min(MAX_QUANTITY, each.quantity + line.quantity) }
          : each,
      );
    });
    this.added.set(line);
  }

  /** Sets the quantity of a line. */
  setQuantity(line: Pick<CartLine, 'productId' | 'size'>, quantity: number): void {
    this.items.update((lines) =>
      lines.map((each) => (sameLine(each, line) ? { ...each, quantity } : each)),
    );
  }

  /** Empties the cart, once its order is placed. */
  clear(): void {
    this.items.set([]);
  }

  /** Removes a line. */
  remove(line: Pick<CartLine, 'productId' | 'size'>): void {
    this.items.update((lines) => lines.filter((each) => !sameLine(each, line)));
  }
}
