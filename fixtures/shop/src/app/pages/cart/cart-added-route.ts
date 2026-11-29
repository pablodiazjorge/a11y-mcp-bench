import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { hasModifierKey } from '@angular/cdk/keycodes';
import { Component, DestroyRef, effect, inject, Injector, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { filter } from 'rxjs';
import { CartStore } from '../../cart/cart-store';
import { CartAddedDialog } from './cart-added-dialog';

/**
 * The route `/cart/added`, which opens the cart's dialog over the cart page (ADR 0010, decision
 * 7). It shows nothing of its own.
 *
 * - **It opens once the cart has its first lines,** and only with a line to show. With none, or
 *   when the cart could not be loaded, it goes to `/cart` in place of itself: "Added to the cart"
 *   then never shows over nothing, and `/cart` shows the cart's real state, empty or its error.
 *   While the cart loads, the cart page behind says so.
 * - **Every way out is a navigation.** The close button, Escape and a click outside go to `/cart`;
 *   a link of the dialog goes to its page. The route then goes, and closes the dialog as it goes,
 *   so the URL and the dialog never disagree. Escape goes to `/cart`, not back in the history,
 *   since an audit opens `/cart/added` with no history (ADR 0010).
 * - **Back and Forward** close the dialog through the CDK's `closeOnNavigation`, and the route
 *   goes with the router's navigation. The dialog's own Escape and outside click are off
 *   (`disableClose`), or a close from them could race that navigation with one to `/cart`.
 * - **Focus** goes into the dialog, on its first control, and the CDK traps it there. When the
 *   dialog goes, focus does not go back to what had it before: opened from its URL, the dialog has
 *   no opener, and opened from "Add to cart", the product page is gone. The navigation's rule
 *   applies instead, and focus moves to the new page's heading, such as "Cart".
 */
@Component({
  selector: 'app-cart-added-route',
  templateUrl: './cart-added-route.html',
  styleUrl: './cart-added-route.css',
})
export class CartAddedRoute {
  private readonly router = inject(Router);
  private readonly dialogs = inject(Dialog);
  private readonly injector = inject(Injector);
  private dialog: DialogRef<unknown, CartAddedDialog> | undefined;

  constructor() {
    const cart = inject(CartStore);
    // Decides once, when the cart's first lines are in; it then reads nothing and never runs again.
    let decided = false;
    effect(() => {
      if (decided) return;
      const status = cart.status();
      if (status === 'loading') return;
      const line = cart.lastAdded();
      decided = true;
      untracked(() => {
        if (status === 'done' && line !== undefined) this.open();
        else void this.router.navigateByUrl('/cart', { replaceUrl: true });
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.dialog?.close();
    });
  }

  private open(): void {
    const toCart = () => void this.router.navigateByUrl('/cart');
    const dialog = this.dialogs.open(CartAddedDialog, {
      ariaLabelledBy: 'cart-added-heading',
      ariaDescribedBy: 'cart-added-line',
      // Left to the CDK, `aria-modal` is `false` (observed), and the rest of the page is hidden
      // with `aria-hidden`; `true` says that the dialog is modal in its own role too.
      ariaModal: true,
      disableClose: true,
      restoreFocus: false,
      injector: this.injector,
      width: '28rem',
      maxWidth: 'calc(100vw - 2rem)',
    });
    dialog.keydownEvents
      .pipe(filter((event) => event.key === 'Escape' && !hasModifierKey(event)))
      .subscribe((event) => {
        event.preventDefault();
        toCart();
      });
    dialog.backdropClick.subscribe(toCart);
    this.dialog = dialog;
  }
}
