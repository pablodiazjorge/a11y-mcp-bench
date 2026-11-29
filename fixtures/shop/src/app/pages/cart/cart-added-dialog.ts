import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CartStore, lineText } from '../../cart/cart-store';
import { formatPrice } from '../../data/products-api';

/**
 * The content of the cart's dialog: what was added, and where to go next. The CDK's container
 * around it is the dialog (`role="dialog"`, `aria-modal`), named by this heading and described by
 * the added line. Its close button goes to `/cart`, which closes the dialog (`CartAddedRoute`).
 */
@Component({
  selector: 'app-cart-added-dialog',
  imports: [RouterLink],
  templateUrl: './cart-added-dialog.html',
  styleUrl: './cart-added-dialog.css',
})
export class CartAddedDialog {
  private readonly router = inject(Router);
  protected readonly cart = inject(CartStore);
  protected readonly lineText = lineText;
  protected readonly formatPrice = formatPrice;

  protected close(): void {
    void this.router.navigateByUrl('/cart');
  }
}
