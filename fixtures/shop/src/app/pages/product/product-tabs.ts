import { Component, computed, input } from '@angular/core';
import { Tab, TabContent, TabList, TabPanel, Tabs } from '@angular/aria/tabs';
import { type Category, CATEGORY_NAMES, type Product } from '../../data/product';

// Invented text, the same for every product of a category.
const CARE: Readonly<Record<Category, string>> = {
  tops: 'Machine wash at 30 °C with similar colors. Dry on a hanger, and iron on medium heat.',
  bottoms: 'Machine wash at 30 °C, inside out. Hang to dry, and iron on medium heat.',
  shoes: 'Wipe clean with a damp cloth. Let them dry away from direct heat.',
  accessories: 'Follow the care label. Keep away from direct heat.',
};

/**
 * Three panels of information about a product, as tabs of Angular Aria (ADR 0010): the arrow
 * keys move between the tabs and show each panel, and Tab goes on into the shown panel. The tab
 * "Care" holds care only: the products have no materials of their own to show.
 *
 * Its ids are fixed, not generated: the page holds one of it, and a fixed id keeps a finding's
 * selector, and so its identifier, the same from one audit to the next (ADR 0004). None ends in a
 * hyphen and digits, which the identifier drops as a counter.
 */
@Component({
  selector: 'app-product-tabs',
  imports: [Tab, TabContent, TabList, TabPanel, Tabs],
  templateUrl: './product-tabs.html',
  styleUrl: './product-tabs.css',
})
export class ProductTabs {
  readonly product = input.required<Product>();

  protected readonly category = computed(() => CATEGORY_NAMES[this.product().category]);
  protected readonly sizes = computed(() => this.product().sizes.join(', '));
  protected readonly care = computed(() => CARE[this.product().category]);
}
