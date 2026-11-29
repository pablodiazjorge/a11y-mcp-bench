import { Component, computed, DOCUMENT, inject, input, linkedSignal, signal } from '@angular/core';
import { Listbox, Option } from '@angular/aria/listbox';
import { form, FormField, FormRoot, max, min, required, validate } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { addedText, CartStore } from '../../cart/cart-store';
import type { Product } from '../../data/product';
import { StatusAnnouncer } from '../../shell/status-announcer';

/** The most of one product that a single "Add to cart" takes. */
export const MAX_QUANTITY = 10;

export const SIZE_ERROR = 'Choose a size.';
export const QUANTITY_ERROR = `Enter a whole number from 1 to ${String(MAX_QUANTITY)}.`;

/** What the form holds: the size as the listbox gives it, a list of one, and the quantity. */
interface OrderDraft {
  readonly size: string[];
  readonly quantity: number | null;
}

/**
 * The form that adds a product to the cart: its size, from an Angular Aria listbox, and a
 * quantity, from a native number field (ADR 0010). A product in one size shows that size, with
 * no choice to make.
 *
 * The listbox selects only on Space or Enter (`selectionMode="explicit"`), not as the arrow keys
 * move: moving through the sizes then does not change the form, nor clear an error, until the
 * user chooses. Angular Aria's default, `follow`, would also choose the first size at load.
 *
 * The errors are written by hand, since the app has no field component yet, and the field gets
 * `aria-invalid`. On a failed submission, focus moves to the first field in error, which a
 * screen reader then reads with its error.
 * - The quantity's error is its description (`aria-describedby`).
 * - The size's error joins the listbox's name (`aria-labelledby`). Tab enters the listbox on an
 *   option, which carries neither the listbox's description nor its invalid state, while a
 *   screen reader names the listbox that it enters. A description too would say the error twice
 *   when the listbox itself has focus.
 * - `aria-required` on the listbox is written by hand too: neither Angular Aria nor Signal Forms
 *   sets it there.
 *
 * Its ids are fixed, not generated: the page holds one of it, and a fixed id keeps a finding's
 * selector, and so its identifier, the same from one audit to the next (ADR 0004). None ends in a
 * hyphen and digits, which the identifier drops as a counter: a size's option is
 * `order-size-38-option`, not `order-size-38`.
 */
@Component({
  selector: 'app-add-to-cart',
  imports: [FormField, FormRoot, Listbox, Option, RouterLink],
  templateUrl: './add-to-cart.html',
  styleUrl: './add-to-cart.css',
})
export class AddToCart {
  private readonly cart = inject(CartStore);
  private readonly announcer = inject(StatusAnnouncer);
  private readonly document = inject(DOCUMENT);

  readonly product = input.required<Product>();

  /** The one size of a product that has no other, which needs no choice. */
  protected readonly onlySize = computed(() => {
    const { sizes } = this.product();
    return sizes.length === 1 ? sizes[0] : undefined;
  });
  /** The form's values, reset for each product. */
  private readonly draft = linkedSignal<OrderDraft>(() => {
    const only = this.onlySize();
    return { size: only === undefined ? [] : [only], quantity: 1 };
  });
  protected readonly order = form(
    this.draft,
    (path) => {
      validate(path.size, ({ value }) =>
        value().length === 1 ? undefined : { kind: 'size', message: SIZE_ERROR },
      );
      required(path.quantity, { message: QUANTITY_ERROR });
      min(path.quantity, 1, { message: QUANTITY_ERROR });
      max(path.quantity, MAX_QUANTITY, { message: QUANTITY_ERROR });
      validate(path.quantity, ({ value }) => {
        const quantity = value();
        return quantity === null || Number.isInteger(quantity)
          ? undefined
          : { kind: 'whole', message: QUANTITY_ERROR };
      });
    },
    {
      name: 'order',
      submission: {
        action: () => {
          this.addToCart();
          return Promise.resolve(undefined);
        },
        // Focus moves to the first field in error, whose error a screen reader then reads with
        // it. When that field has focus already, as when Enter submits from the quantity, focus
        // does not move and a screen reader says nothing, so the status region says the error.
        onInvalid: (order) => {
          const first = order().errorSummary()[0];
          if (first === undefined) return;
          const before = this.document.activeElement;
          first.fieldTree().focusBoundControl();
          if (this.document.activeElement === before) this.announcer.say(first.message ?? '');
        },
      },
    },
  );

  // An error shows once the field is touched: when the user leaves the quantity, or submits.
  protected readonly sizeError = computed(() => {
    const size = this.order.size();
    return size.touched() && size.invalid() ? SIZE_ERROR : '';
  });
  protected readonly quantityError = computed(() => {
    const quantity = this.order.quantity();
    return quantity.touched() && quantity.invalid() ? QUANTITY_ERROR : '';
  });

  /** What the last "Add to cart" added, shown under the button. */
  protected readonly added = signal('');

  private addToCart(): void {
    const { size, quantity } = this.draft();
    const product = this.product();
    const line = {
      productId: product.id,
      name: product.name,
      size: size[0] ?? '',
      quantity: quantity ?? 1,
      priceCents: product.priceCents,
    };
    this.cart.add(line);
    // A later change opens the cart's dialog here, on its own route, `/cart/added` (ADR 0010,
    // decision 7); until then, the status region says what was added, and the page shows it.
    const text = addedText(line);
    this.announcer.say(text);
    this.added.set(text);
  }
}
