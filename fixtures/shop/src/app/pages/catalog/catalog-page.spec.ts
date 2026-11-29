import { Location } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { App } from '../../app';
import { routes } from '../../app.routes';
import { MOCK_MODE, mockApiInterceptor, type MockMode } from '../../data/mock-api';

/**
 * The shell at `url`, with the catalog in it, and the mock API in `mode`. The first navigation
 * carries `state`, as a reload does with the state of its history entry.
 */
async function open(url: string, mode: MockMode = 'data', state?: Record<string, string>) {
  TestBed.configureTestingModule({
    imports: [App],
    providers: [
      provideRouter(routes, withComponentInputBinding()),
      provideHttpClient(withInterceptors([mockApiInterceptor])),
      { provide: MOCK_MODE, useValue: mode },
    ],
  });
  const fixture = TestBed.createComponent(App);
  const router = TestBed.inject(Router);
  // As at the app's bootstrap, the shell renders before the first navigation, and the router
  // follows Back and Forward.
  fixture.detectChanges();
  router.setUpLocationChangeListener();
  await router.navigateByUrl(url, state === undefined ? {} : { state });
  if (mode === 'loading') {
    // A request that never ends keeps the app from being stable, so the state is read at once;
    // the status region gets its text after the first render.
    fixture.detectChanges();
    fixture.detectChanges();
  } else {
    await fixture.whenStable();
  }
  const page = fixture.nativeElement as HTMLElement;
  const find = <T extends Element>(selector: string): T => {
    const element = page.querySelector<T>(selector);
    if (element === null) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  // Each action of the user waits for the app to render, as the next action of a real user does.
  /** Clicks a button or a link, after focusing it as the keyboard would. */
  const press = async (element: HTMLElement) => {
    element.focus();
    element.click();
    await fixture.whenStable();
  };
  /** Types into a field. */
  const type = async (selector: string, text: string) => {
    const field = find<HTMLInputElement>(selector);
    field.value = text;
    field.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  /** Chooses an option of a select. */
  const choose = async (selector: string, value: string) => {
    const select = find<HTMLSelectElement>(selector);
    select.value = value;
    select.dispatchEvent(new Event('input'));
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  };
  /** Goes back or forward in the browser's history to `url`; the router follows a moment later. */
  const traverse = async (step: 'back' | 'forward', url: string) => {
    TestBed.inject(Location)[step]();
    await vi.waitFor(() => {
      expect(router.url).toBe(url);
    });
    await fixture.whenStable();
  };
  const back = (url: string) => traverse('back', url);
  const forward = (url: string) => traverse('forward', url);
  /** Checks a radio button. */
  const check = async (name: string) => {
    radio(page, name).click();
    await fixture.whenStable();
  };
  return {
    page,
    router,
    fixture,
    find,
    press,
    type,
    choose,
    check,
    back,
    forward,
    names: () => [...page.querySelectorAll('.card .name')].map((name) => name.textContent.trim()),
    region: () => find('[role="status"]'),
    announced: () => find('[role="status"]').textContent.trim(),
    apply: () => find<HTMLButtonElement>('button[type="submit"]'),
    pageLink: (name: string) =>
      [...page.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Pagination"] a')].find(
        (link) => (link.getAttribute('aria-label') ?? link.textContent.trim()) === name,
      ),
  };
}

const radio = (page: HTMLElement, name: string) => {
  const label = [...page.querySelectorAll('.choice')].find(
    (choice) => choice.textContent.trim() === name,
  );
  const input = label?.querySelector('input');
  if (input === null || input === undefined) throw new Error(`no radio button named ${name}`);
  return input;
};

/** The text of the status region after each change, as a screen reader would meet it. */
function watch(region: Element): string[] {
  const texts: string[] = [];
  new MutationObserver(() => texts.push(region.textContent.trim())).observe(region, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return texts;
}

describe('the catalog page', () => {
  it('shows the first page of products, each a link with its picture, and its price', async () => {
    const { page, names, announced, find } = await open('/catalog');

    expect(find('h1').textContent.trim()).toBe('Catalog');
    expect(names()).toEqual([
      'Linen shirt',
      'Oxford shirt',
      'Striped T-shirt',
      'Merino sweater',
      'Chino trousers',
      'Wide-leg jeans',
      'Drawstring shorts',
      'Corduroy trousers',
    ]);
    const card = find('.card');
    const link = card.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/product/linen-shirt');
    expect(link?.textContent.trim()).toBe('Linen shirt');
    expect(link?.querySelector('h3')?.textContent.trim()).toBe('Linen shirt');
    const picture = link?.querySelector('img');
    expect(picture?.getAttribute('alt')).toBe('');
    expect(picture?.getAttribute('src')).toBe('/images/products/linen-shirt.svg');
    expect(card.querySelector('.price')?.textContent.trim()).toBe('€39.00');
    // No link or control inside another.
    expect(page.querySelectorAll('a a, a button, a input, button a')).toHaveLength(0);
    expect(find('.count').textContent.trim()).toBe('16 products');
    expect(announced()).toBe('16 products');
  });

  it('has headings for the filters, the results and each product', async () => {
    const { page } = await open('/catalog');

    const headings = [...page.querySelectorAll('main h1, main h2, main h3')].map(
      (heading) => `${heading.tagName} ${heading.textContent.trim()}`,
    );
    expect(headings.slice(0, 4)).toEqual([
      'H1 Catalog',
      'H2 Filter products',
      'H2 Products, page 1 of 2',
      'H3 Linen shirt',
    ]);
    expect(headings).toHaveLength(3 + 8);
  });

  it('labels each control of the filters', async () => {
    const { page, find } = await open('/catalog');

    const form = find('form[role="search"]');
    expect(form.getAttribute('aria-labelledby')).toBe('filters-heading');
    expect(find('fieldset legend').textContent.trim()).toBe('Category');
    for (const control of page.querySelectorAll('select, input:not([type="radio"])')) {
      const label = page.querySelector(`label[for="${control.id}"]`);
      expect(label?.textContent.trim(), control.id).not.toBe('');
    }
    expect(find('label[for="filter-max"]').textContent.trim()).toBe('Maximum price, in euros');
    // The browser refuses a price that the URL could not carry, with its own message.
    const price = find<HTMLInputElement>('#filter-max');
    expect([price.min, price.max, price.step]).toEqual(['0', '999999', '1']);
    expect(find<HTMLFormElement>('form').noValidate).toBe(false);
    const radios = [...page.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((input) => input.closest('label')?.textContent.trim())).toEqual([
      'All',
      'Tops',
      'Bottoms',
      'Shoes',
      'Accessories',
    ]);
    // One name, so that the radio buttons are one group: one Tab stop, and arrows inside it.
    expect(new Set(radios.map((input) => input.name)).size).toBe(1);
    expect(radios[0]?.name).not.toBe('');
  });

  describe('reads its filter from the URL', () => {
    it.each([
      ['a category', '/catalog?category=shoes', 4, 'Canvas sneakers'],
      ['a size', '/catalog?size=M', 6, 'Linen shirt'],
      ['a maximum price', '/catalog?max=30', 5, 'Striped T-shirt'],
      ['a keyword', '/catalog?q=leather', 2, 'Leather boots'],
      [
        'all of them at once',
        '/catalog?category=shoes&size=42&max=50&q=canvas',
        1,
        'Canvas sneakers',
      ],
    ])('with %s', async (_case, url, count, first) => {
      const { names, announced } = await open(url);

      expect(names()).toHaveLength(count);
      expect(names()[0]).toBe(first);
      expect(announced()).toBe(count === 1 ? '1 product' : `${String(count)} products`);
    });

    it('and shows it in the form', async () => {
      const { page, find } = await open('/catalog?category=shoes&size=42&max=100&q=boots');

      expect(radio(page, 'Shoes').checked).toBe(true);
      expect(radio(page, 'All').checked).toBe(false);
      expect(find<HTMLSelectElement>('#filter-size').value).toBe('42');
      expect(find<HTMLInputElement>('#filter-max').value).toBe('100');
      expect(find<HTMLInputElement>('#filter-keyword').value).toBe('boots');
    });

    it('and ignores a value that it cannot read', async () => {
      const { page, names } = await open('/catalog?category=hats&max=cheap');

      expect(names()).toHaveLength(8);
      expect(radio(page, 'All').checked).toBe(true);
    });
  });

  it('says so when no product matches, and shows no list and no pages', async () => {
    const { page, find, announced } = await open('/catalog?category=accessories&max=10');

    expect(find('.count').textContent.trim()).toBe('No products match these filters');
    expect(announced()).toBe('No products match these filters');
    expect(page.querySelector('.products')).toBeNull();
    expect(page.querySelector('nav[aria-label="Pagination"]')).toBeNull();
    expect(find('#results').textContent.trim()).toBe('Products');
  });

  it('applies the form with its button, keeps focus there and says the new count', async () => {
    const { router, names, apply, press, type, choose, check, announced } = await open(
      '/catalog?page=2&mock=error',
    );

    await check('Shoes');
    await choose('#filter-size', '42');
    await type('#filter-max', '100');
    await type('#filter-keyword', ' running ');
    // Nothing applies before the button.
    expect(names()).toHaveLength(8);
    await press(apply());

    expect(router.url).toBe('/catalog?mock=error&category=shoes&size=42&max=100&q=running');
    expect(names()).toEqual(['Running shoes']);
    expect(document.activeElement).toBe(apply());
    expect(announced()).toBe('1 product');
  });

  it('says the count again when a new filter finds as many products as the last', async () => {
    const { apply, press, check, region, announced } = await open('/catalog?category=tops');
    expect(announced()).toBe('4 products');
    await check('Shoes');
    const texts = watch(region());

    await press(apply());
    await vi.waitFor(() => {
      expect(announced()).toBe('4 products');
      expect(texts.length).toBeGreaterThan(0);
    });

    // The region's text changed, so a screen reader reads it, and ended with the count.
    expect(texts.at(-1)).toBe('4 products');
    expect(texts.slice(0, -1)).not.toContain('4 products');
  });

  it('clears the filters, an unapplied keyword too, and keeps the rest of the URL', async () => {
    const { router, find, names, press, type, announced } = await open(
      '/catalog?category=shoes&q=boots&mock=error',
    );
    const keyword = find<HTMLInputElement>('#filter-keyword');
    await type('#filter-keyword', 'boots and more');
    const clear = find<HTMLButtonElement>('button.clear');
    expect(clear.textContent.trim()).toBe('Clear filters');

    await press(clear);

    expect(router.url).toBe('/catalog?mock=error');
    expect(keyword.value).toBe('');
    expect(names()).toHaveLength(8);
    expect(document.activeElement).toBe(clear);
    expect(announced()).toBe('16 products');
  });

  it('empties an unapplied field when there is no filter to clear', async () => {
    const { router, find, press, type } = await open('/catalog');
    const keyword = find<HTMLInputElement>('#filter-keyword');
    await type('#filter-keyword', 'linen');

    await press(find('button.clear'));

    expect(router.url).toBe('/catalog');
    expect(keyword.value).toBe('');
  });

  it("shows the URL's filter again in the form after Back", async () => {
    const { page, router, apply, press, check, back } = await open('/catalog?category=shoes');
    await check('Tops');
    await press(apply());
    expect(router.url).toBe('/catalog?category=tops');

    await back('/catalog?category=shoes');

    expect(radio(page, 'Shoes').checked).toBe(true);
    expect(radio(page, 'Tops').checked).toBe(false);
  });

  describe('pagination', () => {
    it('is not there when the products fit one page', async () => {
      const { page, names } = await open('/catalog?category=shoes');

      expect(names()).toHaveLength(4);
      expect(page.querySelector('nav[aria-label="Pagination"]')).toBeNull();
    });

    it('starts on page 1 of 2, with no link back', async () => {
      const { find, pageLink } = await open('/catalog?mock=error');

      const nav = find('nav[aria-label="Pagination"]');
      expect(nav.querySelector('.position')?.textContent.trim()).toBe('Page 1 of 2');
      const links = [...nav.querySelectorAll('a')].map((link) => link.textContent.trim());
      expect(links).toEqual(['1', '2', 'Next']);
      expect(pageLink('Page 1')?.getAttribute('aria-current')).toBe('page');
      expect(pageLink('Page 2')?.hasAttribute('aria-current')).toBe(false);
      // The first page's URL is the catalog's own; every link keeps the rest of the URL.
      expect(pageLink('Page 1')?.getAttribute('href')).toBe('/catalog?mock=error');
      expect(pageLink('Page 2')?.getAttribute('href')).toBe('/catalog?mock=error&page=2');
      expect(pageLink('Next')?.getAttribute('href')).toBe('/catalog?mock=error&page=2');
    });

    it('reads the page from the URL, with its filter', async () => {
      const { names, find, pageLink, announced } = await open('/catalog?size=M&page=2');

      // Six products in size M fit one page, so page 2 shows the last page, the first.
      expect(names()).toHaveLength(6);
      expect(find('#results').textContent.trim()).toBe('Products');
      expect(pageLink('Previous')).toBeUndefined();
      expect(announced()).toBe('6 products');
    });

    it.each([
      ['a page past the last', '99', 'Page 2 of 2'],
      ['a page that is not a number', 'x', 'Page 1 of 2'],
    ])('shows a real page for %s', async (_case, value, position) => {
      const { find } = await open(`/catalog?page=${value}`);

      expect(find('.position').textContent.trim()).toBe(position);
    });

    it('moves focus to the heading of the new page after a link of the pagination', async () => {
      const { router, find, names, pageLink, press } = await open('/catalog?mock=error');
      const next = pageLink('Next');
      if (next === undefined) throw new Error('no Next link');

      await press(next);

      expect(router.url).toBe('/catalog?mock=error&page=2');
      expect(names()).toHaveLength(8);
      expect(names()[0]).toBe('Canvas sneakers');
      const heading = find<HTMLElement>('#results');
      expect(heading.tagName).toBe('H2');
      expect(heading.textContent.trim()).toBe('Products, page 2 of 2');
      expect(document.activeElement).toBe(heading);
      expect(pageLink('Next')).toBeUndefined();
      expect(pageLink('Previous')?.getAttribute('href')).toBe('/catalog?mock=error');
      expect(pageLink('Page 2')?.getAttribute('aria-current')).toBe('page');
    });

    it('leaves focus alone on a reload of a page that a link of the pagination opened', async () => {
      const { find } = await open('/catalog?page=2', 'data', { focus: 'results' });

      expect(find('#results').textContent.trim()).toBe('Products, page 2 of 2');
      expect(document.activeElement).toBe(document.body);
    });

    it('leaves focus on the button when a filter takes the list back to page 1', async () => {
      const { router, pageLink, apply, press, check } = await open('/catalog');
      const next = pageLink('Next');
      if (next === undefined) throw new Error('no Next link');
      await press(next);

      await check('Bottoms');
      await press(apply());

      expect(router.url).toBe('/catalog?category=bottoms');
      expect(document.activeElement).toBe(apply());
    });

    it('leaves focus where it is after Back and Forward', async () => {
      const { pageLink, apply, press, back, forward } = await open('/catalog');
      const next = pageLink('Next');
      if (next === undefined) throw new Error('no Next link');
      await press(next);
      apply().focus();

      await back('/catalog');
      expect(document.activeElement).toBe(apply());

      // The history entry of page 2 keeps the state of the link that made it.
      await forward('/catalog?page=2');
      expect(document.activeElement).toBe(apply());
    });
  });

  it('says that the products load, while they do', async () => {
    const { find, announced } = await open('/catalog', 'loading');

    expect(find('h1').textContent.trim()).toBe('Catalog');
    expect(find('.message').textContent.trim()).toBe('Loading products…');
    expect(announced()).toBe('Loading products…');
  });

  it('says that the products could not be loaded, and offers to try again', async () => {
    const { find } = await open('/catalog', 'error');

    const alert = find('[role="alert"]');
    expect(alert.textContent).toContain('The products could not be loaded.');
    expect(alert.querySelector('button')?.textContent.trim()).toBe('Try again');
  });
});
