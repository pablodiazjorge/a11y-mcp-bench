import { Component, computed, input } from '@angular/core';
import type { Product } from '../../data/product';
import { sizeChart } from '../../data/size-charts';

/**
 * The size guide of a product, closed until the user opens it: a native `<details>`, which the
 * browser opens and closes with a click, Enter or Space, and announces as expanded or collapsed.
 * Its table has a caption and a header for each column and each row. A product in one size has
 * no guide.
 */
@Component({
  selector: 'app-size-guide',
  templateUrl: './size-guide.html',
  styleUrl: './size-guide.css',
})
export class SizeGuide {
  readonly product = input.required<Product>();

  protected readonly chart = computed(() => sizeChart(this.product()));
}
