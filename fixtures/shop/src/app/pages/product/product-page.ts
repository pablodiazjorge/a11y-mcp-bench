import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs';
import { formatPrice, productResource } from '../../data/products-api';
import { LoadState, type LoadStatus } from '../../shared/load-state';
import { shopTitle } from '../../shell/shop-title-strategy';
import { AddToCart } from './add-to-cart';
import { ProductTabs } from './product-tabs';
import { SizeGuide } from './size-guide';

/**
 * A product: its name, picture, price and description, the form that adds it to the cart, its
 * information in tabs and its size guide.
 */
@Component({
  selector: 'app-product-page',
  imports: [AddToCart, LoadState, ProductTabs, RouterLink, SizeGuide],
  templateUrl: './product-page.html',
  styleUrl: './product-page.css',
})
export class ProductPage {
  /** The product's id, from the route. */
  readonly id = input.required<string>();
  protected readonly product = productResource(() => this.id());
  protected readonly item = computed(() =>
    this.product.hasValue() ? this.product.value() : undefined,
  );
  /** The API knows no product with this id. */
  protected readonly notFound = computed(
    () => (this.product.error() as HttpErrorResponse | undefined)?.status === 404,
  );
  protected readonly status = computed<LoadStatus>(() => {
    if (this.item() !== undefined || this.notFound()) return 'done';
    return this.product.error() === undefined ? 'loading' : 'error';
  });
  /**
   * One heading for every state, whose text changes: focus moves to it after a navigation, and a
   * heading replaced when the data arrives would take the focus with it.
   */
  protected readonly heading = computed(
    () => this.item()?.name ?? (this.notFound() ? 'Product not found' : 'Product'),
  );
  protected readonly formatPrice = formatPrice;

  constructor() {
    // The route's title, "Product", names no product: once the data arrives, the title names it,
    // such as "Linen shirt - Shop", or says that it was not found. The router sets the route's
    // title as each navigation ends, before this effect runs, so the effect runs again after each
    // one, the next product's included.
    const title = inject(Title);
    const ended = toSignal(
      inject(Router).events.pipe(filter((event) => event instanceof NavigationEnd)),
    );
    effect(() => {
      ended();
      title.setTitle(shopTitle(this.heading()));
    });
  }
}
