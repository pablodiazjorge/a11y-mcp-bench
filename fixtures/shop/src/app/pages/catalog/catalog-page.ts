import {
  afterNextRender,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField, max, min } from '@angular/forms/signals';
import { ActivatedRoute, NavigationEnd, type Params, Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs';
import {
  CATEGORIES,
  CATEGORY_NAMES,
  LETTER_SIZES,
  ONE_SIZE,
  SHOE_SIZES,
  WAIST_SIZES,
} from '../../data/product';
import { formatPrice, productListResource } from '../../data/products-api';
import { LoadState, type LoadStatus } from '../../shared/load-state';
import {
  countText,
  draftOf,
  EMPTY_DRAFT,
  MAX_PRICE_EUROS,
  pageParam,
  paginate,
  paramsOf,
  readCatalogFilter,
  readPage,
} from './catalog-query';

/** The navigation state of a link of the pagination, which moves focus to the results. */
const TO_RESULTS = { focus: 'results' } as const;

/**
 * The catalog: a form of filters, the products that match it, eight to a page, and the links to
 * the other pages. The filter and the page live in the URL's query string, so each state has a
 * URL, and the browser's Back button undoes a filter.
 *
 * The filters apply with a button, or with Enter in a field, not on each change: the arrow keys
 * check each radio button that they pass, and the list would change, and be announced, at each
 * one; a keyword would change the URL at each key. When they apply, focus stays where it is, since
 * only the query string changes, and the shell's status region says the number of products.
 */
@Component({
  selector: 'app-catalog-page',
  imports: [RouterLink, FormField, LoadState],
  templateUrl: './catalog-page.html',
  styleUrl: './catalog-page.css',
})
export class CatalogPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);

  // The query parameters of the URL, which the router binds by name.
  readonly category = input<string>();
  readonly size = input<string>();
  readonly max = input<string>();
  readonly q = input<string>();
  readonly page = input<string>();

  /** The filter of the URL, which the list shows. */
  private readonly filter = computed(() =>
    readCatalogFilter({
      category: this.category(),
      size: this.size(),
      max: this.max(),
      q: this.q(),
    }),
  );
  /**
   * The form's values: the URL's filter, until the user changes a control. A new filter in the
   * URL, from the form or from Back, sets them again.
   */
  private readonly draft = linkedSignal(() => draftOf(this.filter()));
  // Signal Forms (ADR 0010) keeps the controls and the values in step both ways. Its `name` gives
  // the controls of one field one `name`, so the radio buttons are one group, and `min` and `max`
  // give the price field its native `min` and `max`. The form has no `formRoot`, which would turn
  // off the browser's own check of the fields: a negative price, one with cents or one too large
  // for the URL stops at the browser's message.
  protected readonly filters = form(
    this.draft,
    (path) => {
      min(path.max, 0);
      max(path.max, MAX_PRICE_EUROS);
    },
    { name: 'filters' },
  );

  protected readonly products = productListResource(() => this.filter());
  protected readonly list = computed(() =>
    this.products.hasValue() ? this.products.value() : undefined,
  );
  protected readonly status = computed<LoadStatus>(() => {
    if (this.list() !== undefined) return 'done';
    return this.products.error() === undefined ? 'loading' : 'error';
  });
  /** The number of products that match, on every page, such as "16 products". */
  protected readonly count = computed(() => countText(this.list()?.length ?? 0));
  /** The page of the list that the URL asks for. */
  protected readonly shown = computed(() => paginate(this.list() ?? [], readPage(this.page())));
  protected readonly pageNumbers = computed(() =>
    Array.from({ length: this.shown().pages }, (_, index) => index + 1),
  );
  /** The heading of the results, which takes focus after a link of the pagination. */
  protected readonly heading = computed(() => {
    const { page, pages } = this.shown();
    return pages > 1 ? `Products, page ${String(page)} of ${String(pages)}` : 'Products';
  });
  private readonly results = viewChild.required<ElementRef<HTMLElement>>('results');

  protected readonly categories = CATEGORIES.map((value) => ({
    value,
    name: CATEGORY_NAMES[value],
  }));
  protected readonly sizeGroups = [
    { label: 'Letter sizes', sizes: LETTER_SIZES },
    { label: 'Waist sizes, in inches', sizes: WAIST_SIZES },
    { label: 'European shoe sizes', sizes: SHOE_SIZES },
    { label: 'Other', sizes: ONE_SIZE },
  ];
  protected readonly toResults = TO_RESULTS;
  protected readonly pageParam = pageParam;
  protected readonly formatPrice = formatPrice;

  constructor() {
    // A link of the pagination replaces the list that the user was reading, and the link itself
    // may go, as Next does on the last page. So focus moves to the heading of the results, which
    // names the new page, and Tab goes on to its first product. Only that link's navigation does
    // it: never Back or Forward, nor a filter. Nor does the navigation that put the page on screen
    // (`shownBy`): a reload of page 2 repeats the link's state, which the browser's history
    // keeps, and on a load focus stays where the browser puts it.
    // The page is created during that navigation, or just after it when the outlet comes later.
    const shownBy = (this.router.currentNavigation() ?? this.router.lastSuccessfulNavigation())?.id;
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((end) => {
        if (end.id === shownBy) return;
        const navigation = this.router.lastSuccessfulNavigation();
        if (navigation?.trigger !== 'imperative') return;
        if (navigation.extras.state?.['focus'] !== TO_RESULTS.focus) return;
        afterNextRender(
          () => {
            this.results().nativeElement.focus();
          },
          { injector: this.injector },
        );
      });
  }

  /** Applies the form's filter, from the first page. */
  protected apply(event: Event): void {
    event.preventDefault();
    this.navigate(paramsOf(this.draft()));
  }

  /**
   * Empties the form and removes the filter from the URL. The form empties at once, since a URL
   * with no filter to remove does not change, and an unapplied keyword would stay.
   */
  protected clear(): void {
    this.draft.set(EMPTY_DRAFT);
    this.navigate(paramsOf(EMPTY_DRAFT));
  }

  private navigate(queryParams: Params): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }
}
