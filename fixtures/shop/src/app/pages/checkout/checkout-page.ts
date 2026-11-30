import { HttpClient } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DOCUMENT,
  effect,
  type ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  applyWhen,
  email,
  form,
  FormField,
  FormRoot,
  pattern,
  required,
  type SchemaPathTree,
  type ValidationError,
} from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { CartStore, lineText } from '../../cart/cart-store';
import { COUNTRIES } from '../../data/countries';
import {
  type Address,
  DELIVERY_OPTIONS,
  type Delivery,
  type PlacedOrder,
  placeOrder,
} from '../../data/order-api';
import { formatPrice } from '../../data/products-api';
import { AppField, FieldControl, fieldId } from '../../shared/field';
import { LoadState } from '../../shared/load-state';
import { StatusAnnouncer } from '../../shell/status-announcer';

/** What the checkout form holds, in the order of its fields on the page. */
interface CheckoutDraft {
  readonly email: string;
  readonly shipping: Address;
  readonly sameAsShipping: boolean;
  readonly billing: Address;
  readonly delivery: Delivery;
}

const EMPTY_ADDRESS: Address = { name: '', line1: '', city: '', postalCode: '', country: '' };

/** Three to ten letters, digits, spaces or hyphens, starting and ending with a letter or digit. */
const POSTAL_CODE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,8}[A-Za-z0-9]$/;

/** The rules of an address; `section` starts each error, as "Shipping address" or "Billing address". */
function address(path: SchemaPathTree<Address>, section: string): void {
  required(path.name, { message: `${section}: enter a full name.` });
  required(path.line1, { message: `${section}: enter the street address.` });
  required(path.city, { message: `${section}: enter the city.` });
  required(path.postalCode, { message: `${section}: enter the postal code.` });
  pattern(path.postalCode, POSTAL_CODE, {
    message: `${section}: enter a postal code of 3 to 10 letters, digits, spaces or hyphens.`,
  });
  required(path.country, { message: `${section}: choose a country.` });
}

/**
 * The checkout: a summary of the order, and the form that places it, in Signal Forms with the
 * app's field component (ADR 0010, decision 3).
 *
 * - **Errors** show once a field is touched, or after a submission. A submission with errors
 *   shows a summary above the form, built from `errorSummary()`, and moves focus to its heading,
 *   which says how many fields have a problem: a screen reader user then hears that the order did
 *   not go, and how much is wrong, before reaching the fields, and each link of the summary moves
 *   focus to its field with `focusBoundControl()`. Nothing else announces it, so it is said once.
 * - **The billing address** is the shipping address unless the user says otherwise. Unchecking
 *   "Same as shipping address" shows its fields filled with the shipping address, so nothing
 *   entered before is asked again (3.3.7). A billing field that the user has changed keeps its
 *   value when the box is checked and unchecked again.
 * - **Placing the order** sends `POST /api/orders`, a user's action, never a request at load. The
 *   cart then empties, the page shows the order's number, focus moves to its heading and the
 *   status region says the number. The confirmation has no URL of its own, unlike the other
 *   states that ADR 0010 (decision 7) gives one: it comes only after the order is placed, a write
 *   that an audit never sends, so no audit reaches it, and a reload shows the empty cart.
 */
@Component({
  selector: 'app-checkout-page',
  imports: [AppField, FieldControl, FormField, FormRoot, LoadState, RouterLink],
  templateUrl: './checkout-page.html',
  styleUrl: './checkout-page.css',
})
export class CheckoutPage {
  private readonly http = inject(HttpClient);
  private readonly announcer = inject(StatusAnnouncer);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  protected readonly cart = inject(CartStore);

  protected readonly countries = COUNTRIES;
  protected readonly deliveryOptions = DELIVERY_OPTIONS;
  protected readonly formatPrice = formatPrice;
  protected readonly lineText = lineText;

  private readonly draft = signal<CheckoutDraft>({
    email: '',
    shipping: EMPTY_ADDRESS,
    sameAsShipping: true,
    billing: EMPTY_ADDRESS,
    delivery: 'standard',
  });
  protected readonly checkout = form(
    this.draft,
    (path) => {
      required(path.email, { message: 'Enter your email address.' });
      email(path.email, {
        message: 'Enter an email address in the right format, such as name@example.com.',
      });
      address(path.shipping, 'Shipping address');
      applyWhen(
        path.billing,
        ({ valueOf }) => !valueOf(path.sameAsShipping),
        (billing) => {
          address(billing, 'Billing address');
        },
      );
    },
    {
      name: 'checkout',
      submission: {
        action: async () => {
          await this.send();
          return undefined;
        },
        onInvalid: () => {
          this.showSummary.set(true);
          this.focusAfterRender('error-summary-heading');
        },
      },
    },
  );

  /** Whether a submission with errors asked for the summary; it stays while errors remain. */
  private readonly showSummary = signal(false);
  protected readonly errors = computed(() =>
    this.showSummary() ? this.checkout().errorSummary() : [],
  );
  protected readonly deliveryCents = computed(
    () =>
      DELIVERY_OPTIONS.find((option) => option.value === this.draft().delivery)?.priceCents ?? 0,
  );
  /** The order once placed, or why it could not be sent. */
  protected readonly placed = signal<PlacedOrder | undefined>(undefined);
  protected readonly sendError = signal(false);
  private readonly confirmation = viewChild<ElementRef<HTMLElement>>('confirmation');

  constructor() {
    // Unchecking "Same as shipping address" fills the billing address with the shipping one, but
    // for the billing fields that the user has changed (`dirty`), which keep their value.
    let same = true;
    effect(() => {
      const now = this.draft().sameAsShipping;
      if (now === same) return;
      same = now;
      if (!now) {
        untracked(() => {
          const billing = this.checkout.billing;
          this.draft.update((draft) => {
            const value = (key: keyof Address) =>
              billing[key]().dirty() ? draft.billing[key] : draft.shipping[key];
            return {
              ...draft,
              billing: {
                name: value('name'),
                line1: value('line1'),
                city: value('city'),
                postalCode: value('postalCode'),
                country: value('country'),
              },
            };
          });
        });
      }
    });
  }

  /** The `id` of a field's control, as `FieldControl` gives it, for a link of the summary. */
  protected idOf(error: ValidationError.WithFieldTree): string {
    return fieldId(error.fieldTree().name());
  }

  /**
   * Moves focus to the field of an error, and stays on the page: with `<base href="/">`, the
   * link's `#id` would resolve to `/#id` and leave the checkout. The `href` stays so that the link
   * is still a link, which shows where it goes.
   */
  protected focusField(event: Event, error: ValidationError.WithFieldTree): void {
    event.preventDefault();
    error.fieldTree().focusBoundControl();
  }

  private async send(): Promise<void> {
    const draft = this.draft();
    this.sendError.set(false);
    try {
      const order = await placeOrder(this.http, {
        email: draft.email,
        shipping: draft.shipping,
        billing: draft.sameAsShipping ? draft.shipping : draft.billing,
        delivery: draft.delivery,
        lines: this.cart.lines(),
      });
      this.cart.clear();
      this.placed.set(order);
      // After the render that removes the form's load state, which silences the region as it goes.
      afterNextRender(
        () => {
          this.confirmation()?.nativeElement.focus();
          this.announcer.say(`Order ${order.number} placed. You pay on delivery.`);
        },
        { injector: this.injector },
      );
    } catch {
      // An alert, read as it appears; focus stays on the button, to try again.
      this.sendError.set(true);
    }
  }

  private focusAfterRender(id: string): void {
    afterNextRender(
      () => {
        this.document.getElementById(id)?.focus();
      },
      { injector: this.injector },
    );
  }
}
