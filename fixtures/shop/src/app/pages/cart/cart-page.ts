import { afterNextRender, Component, DOCUMENT, inject, Injector, signal } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { CartStore, lineName, MAX_QUANTITY, QUANTITY_ERROR } from '../../cart/cart-store';
import { type CartLine, ONE_SIZE } from '../../data/product';
import { formatPrice } from '../../data/products-api';
import { LoadState } from '../../shared/load-state';
import { StatusAnnouncer } from '../../shell/status-announcer';

/** A line's part of its ids: `leather-boots-42`, or `wool-scarf-one-size`. */
const keyOf = (line: CartLine) =>
  `${line.productId}-${line.size.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/**
 * The cart: its lines, each with a quantity to change and a button to remove it, the subtotal
 * and the way to checkout. The shell's status region says each change and the new subtotal.
 *
 * A quantity changes when the field's value is committed (`change`): when the user leaves the
 * field, presses Enter or steps it with the arrow keys, not at each key typed, which would
 * announce "1" on the way to "10".
 *
 * After a removal, focus moves to the quantity of the line that took the removed line's place,
 * or of the line before it when the last one went: the removed button is gone, and its
 * neighbor's quantity is where the list goes on. Not its neighbor's Remove button, which a second
 * Enter would press. An empty cart moves focus to the heading.
 *
 * The cart's dialog opens over this page, on the child route `/cart/added`.
 */
@Component({
  selector: 'app-cart-page',
  imports: [LoadState, RouterLink, RouterOutlet],
  templateUrl: './cart-page.html',
  styleUrl: './cart-page.css',
})
export class CartPage {
  protected readonly cart = inject(CartStore);
  private readonly announcer = inject(StatusAnnouncer);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);

  /** The lines whose quantity field holds a value that the cart refuses, by key. */
  protected readonly invalid = signal<ReadonlySet<string>>(new Set());

  protected readonly maxQuantity = MAX_QUANTITY;
  protected readonly quantityError = QUANTITY_ERROR;
  protected readonly formatPrice = formatPrice;
  protected readonly lineName = lineName;
  protected readonly key = keyOf;

  protected sizeText(line: CartLine): string {
    return ONE_SIZE.includes(line.size) ? line.size : `Size ${line.size}`;
  }

  protected changeQuantity(line: CartLine, event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    const quantity = text === '' ? Number.NaN : Number(text);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      this.markInvalid(line, true);
      this.announcer.say(`Quantity of ${lineName(line)}: ${QUANTITY_ERROR}`);
      return;
    }
    this.markInvalid(line, false);
    if (quantity === line.quantity) return;
    this.cart.setQuantity(line, quantity);
    this.announcer.say(
      `Quantity of ${lineName(line)}: ${String(quantity)}. Subtotal: ${formatPrice(this.cart.subtotalCents())}`,
    );
  }

  protected remove(line: CartLine, index: number): void {
    this.cart.remove(line);
    this.markInvalid(line, false);
    const lines = this.cart.lines();
    const next = lines[index] ?? lines[index - 1];
    this.announcer.say(
      next === undefined
        ? `Removed ${lineName(line)}. Your cart is empty.`
        : `Removed ${lineName(line)}. Subtotal: ${formatPrice(this.cart.subtotalCents())}`,
    );
    afterNextRender(
      () => {
        const id = next === undefined ? 'cart-heading' : `${keyOf(next)}-quantity`;
        this.document.getElementById(id)?.focus();
      },
      { injector: this.injector },
    );
  }

  private markInvalid(line: CartLine, invalid: boolean): void {
    const key = keyOf(line);
    this.invalid.update((keys) => {
      const next = new Set(keys);
      if (invalid) next.add(key);
      else next.delete(key);
      return next;
    });
  }
}
