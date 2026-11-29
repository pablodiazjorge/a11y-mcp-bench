import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router, TitleStrategy, withComponentInputBinding } from '@angular/router';
import { App } from '../../app';
import { routes } from '../../app.routes';
import { CartStore } from '../../cart/cart-store';
import { MOCK_MODE, mockApiInterceptor, type MockMode } from '../../data/mock-api';
import { ShopTitleStrategy } from '../../shell/shop-title-strategy';
import { QUANTITY_ERROR, SIZE_ERROR } from './add-to-cart';

/** The shell at `/product/<id>`, with the mock API in `mode`. */
async function open(id: string, mode: MockMode = 'data') {
  TestBed.configureTestingModule({
    imports: [App],
    providers: [
      provideRouter(routes, withComponentInputBinding()),
      provideHttpClient(withInterceptors([mockApiInterceptor])),
      { provide: MOCK_MODE, useValue: mode },
      { provide: TitleStrategy, useClass: ShopTitleStrategy },
    ],
  });
  const fixture = TestBed.createComponent(App);
  const router = TestBed.inject(Router);
  // As at the app's bootstrap, the shell renders before the first navigation.
  fixture.detectChanges();
  await router.navigateByUrl(`/product/${id}`);
  if (mode === 'loading') {
    // A request that never ends keeps the app from being stable, so the state is read at once.
    fixture.detectChanges();
    fixture.detectChanges();
  } else {
    await fixture.whenStable();
  }
  const page = fixture.nativeElement as HTMLElement;
  const find = <T extends Element = HTMLElement>(selector: string): T => {
    const element = page.querySelector<T>(selector);
    if (element === null) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
  // Each action of the user waits for the app to render, as the next action of a real user does.
  const settle = () => fixture.whenStable();
  return {
    page,
    router,
    fixture,
    find,
    all,
    settle,
    title: () => TestBed.inject(Title).getTitle(),
    announced: () => find('[role="status"]').textContent.trim(),
    cart: () => TestBed.inject(CartStore).lines(),
    option: (name: string) => {
      const option = all('[role="option"]').find((each) => each.textContent.trim() === name);
      if (option === undefined) throw new Error(`no option named ${name}`);
      return option;
    },
    /** Clicks a button or another target, after focusing it as the keyboard would. */
    press: async (element: HTMLElement) => {
      element.focus();
      element.click();
      await settle();
    },
    /** Presses a key on the focused element. */
    key: async (key: string) => {
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await settle();
    },
    /** Types into the quantity. */
    quantity: async (text: string) => {
      const field = find<HTMLInputElement>('#order-quantity');
      field.value = text;
      field.dispatchEvent(new Event('input'));
      await settle();
    },
    add: () => find<HTMLButtonElement>('button[type="submit"]'),
  };
}

describe('the product page', () => {
  it('names the product in its heading and its title, with its picture, price and description', async () => {
    const { find, title } = await open('leather-boots');

    expect(find('h1').textContent.trim()).toBe('Leather boots');
    expect(title()).toBe('Leather boots - Shop');
    const picture = find<HTMLImageElement>('main img');
    expect(picture.getAttribute('alt')).toBe('Dark brown ankle boot, side view');
    expect(find('.price').textContent.trim()).toBe('€129.00');
    expect(find('.description').textContent.trim()).toBe(
      'Lace-up ankle boots in oiled leather, with a stitched sole.',
    );
  });

  it('names the next product in the title after a link to it', async () => {
    const { router, settle, title } = await open('leather-boots');

    await router.navigateByUrl('/product/linen-shirt');
    await settle();

    expect(title()).toBe('Linen shirt - Shop');
  });

  it("keeps the product's name in the title after a navigation that changes only the fragment", async () => {
    const { router, settle, title } = await open('leather-boots');

    await router.navigateByUrl('/product/leather-boots#size-guide');
    await settle();

    expect(title()).toBe('Leather boots - Shop');
  });

  it('leaves the title to the next page', async () => {
    const { router, settle, title } = await open('leather-boots');

    await router.navigateByUrl('/cart');
    await settle();

    expect(title()).toBe('Cart - Shop');
  });

  it('says that the product does not exist, for an unknown id, with a way back', async () => {
    const { page, find, title } = await open('no-such-product');

    expect(find('h1').textContent.trim()).toBe('Product not found');
    expect(title()).toBe('Product not found - Shop');
    expect(find('main p a').getAttribute('href')).toBe('/catalog');
    expect(page.querySelector('form')).toBeNull();
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('says that the product loads, while it does', async () => {
    const { find, announced, title } = await open('leather-boots', 'loading');

    expect(find('h1').textContent.trim()).toBe('Product');
    expect(find('.message').textContent.trim()).toBe('Loading product…');
    expect(announced()).toBe('Loading product…');
    expect(title()).toBe('Product - Shop');
  });

  it('says that the product could not be loaded, when the API fails', async () => {
    const { find } = await open('leather-boots', 'error');

    expect(find('[role="alert"]').textContent).toContain('The product could not be loaded.');
  });
});

describe('the choice of size', () => {
  it('is a listbox named by its visible label, with one option per size and none chosen', async () => {
    const { find, all } = await open('linen-shirt');

    const listbox = find('[role="listbox"]');
    const label = find(`#${listbox.getAttribute('aria-labelledby') ?? ''}`);
    expect(label.textContent.trim()).toBe('Size');
    expect(listbox.getAttribute('aria-required')).toBe('true');
    expect(listbox.getAttribute('aria-orientation')).toBe('horizontal');
    const options = all('[role="option"]');
    expect(options.map((option) => option.textContent.trim())).toEqual(['XS', 'S', 'M', 'L', 'XL']);
    // Angular Aria selects the first option at load unless the selection is explicit.
    expect(options.map((option) => option.getAttribute('aria-selected'))).toEqual(
      Array<string>(5).fill('false'),
    );
    // One Tab stop: the first option until the user moves.
    expect(options.map((option) => option.getAttribute('tabindex'))).toEqual([
      '0',
      '-1',
      '-1',
      '-1',
      '-1',
    ]);
  });

  it('has ids that stay the same from one load to the next', async () => {
    const { find, option } = await open('linen-shirt');

    expect(find('[role="listbox"]').id).toBe('order-size');
    expect(option('M').id).toBe('order-size-M-option');
  });

  // A finding's identifier hashes its selector without the hyphen and digits that end an id,
  // which it takes for a counter such as `cdk-overlay-0` (ADR 0004). An id such as
  // `order-size-38` would lose its size, and the findings on each size would share a hash and
  // differ only by their position in the page.
  it.each(['linen-shirt', 'chino-trousers', 'running-shoes'])(
    'has no id that ends in a hyphen and digits, on %s with its errors and every tab shown',
    async (id) => {
      const { all, press, add, quantity } = await open(id);
      await quantity('11');
      await press(add());
      for (const tab of all('[role="tab"]')) await press(tab);

      const ids = all('main [id]').map((element) => element.id);
      expect(ids).toEqual(expect.arrayContaining(['order-size-error', 'order-quantity-error']));
      expect(ids.filter((each) => /-\d+$/.test(each))).toEqual([]);
    },
  );

  it('moves with the arrow keys, without choosing, and chooses with Space', async () => {
    const { option, key, press, add, cart } = await open('linen-shirt');
    option('XS').focus();

    await key('ArrowRight');
    await key('ArrowRight');

    expect(document.activeElement).toBe(option('M'));
    expect(option('M').getAttribute('aria-selected')).toBe('false');

    await key(' ');

    expect(option('M').getAttribute('aria-selected')).toBe('true');
    await press(add());
    expect(cart().map((line) => line.size)).toEqual(['M']);
  });

  it('chooses with Enter too, and a second Space clears the choice', async () => {
    const { option, key } = await open('linen-shirt');
    option('XS').focus();

    await key('Enter');
    expect(option('XS').getAttribute('aria-selected')).toBe('true');

    await key(' ');
    expect(option('XS').getAttribute('aria-selected')).toBe('false');
  });

  it('chooses with a click, and the form takes the size', async () => {
    const { option, press, add, cart } = await open('linen-shirt');

    await press(option('L'));
    await press(add());

    expect(option('L').getAttribute('aria-selected')).toBe('true');
    expect(cart()).toEqual([
      { productId: 'linen-shirt', name: 'Linen shirt', size: 'L', quantity: 1, priceCents: 3900 },
    ]);
  });

  it('shows the one size of a product that has no other, with no choice to make', async () => {
    const { page, find, press, add, cart, announced } = await open('wool-scarf');

    expect(page.querySelector('[role="listbox"]')).toBeNull();
    expect(find('.only-size').textContent.trim()).toBe('One size');

    await press(add());

    expect(cart().map((line) => line.size)).toEqual(['One size']);
    expect(announced()).toBe('Added to the cart: Wool scarf, quantity 1');
  });
});

describe('a missing size', () => {
  it('stops the form with an error tied to the listbox, which takes focus', async () => {
    const { find, press, add, cart, announced } = await open('linen-shirt');

    await press(add());

    const listbox = find('[role="listbox"]');
    const error = find('#order-size-error');
    expect(error.textContent.trim()).toBe(SIZE_ERROR);
    // The error joins the listbox's name, which a screen reader says when Tab enters an option.
    expect(listbox.getAttribute('aria-labelledby')).toBe('order-size-label order-size-error');
    expect(listbox.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(listbox);
    expect(cart()).toEqual([]);
    expect(announced()).toBe('');
  });

  it('goes away once a size is chosen', async () => {
    const { page, find, option, press, add } = await open('linen-shirt');
    await press(add());

    await press(option('S'));

    expect(page.querySelector('#order-size-error')).toBeNull();
    expect(find('[role="listbox"]').hasAttribute('aria-invalid')).toBe(false);
    expect(find('[role="listbox"]').getAttribute('aria-labelledby')).toBe('order-size-label');
  });
});

describe('the quantity', () => {
  it('is a labeled number field from 1 to 10, at 1', async () => {
    const { find } = await open('linen-shirt');

    const field = find<HTMLInputElement>('#order-quantity');
    expect(find('label[for="order-quantity"]').textContent.trim()).toBe('Quantity');
    expect([field.type, field.min, field.max, field.value]).toEqual(['number', '1', '10', '1']);
  });

  it.each(['0', '11', '2.5', ''])('refuses %j with an error tied to the field', async (text) => {
    const { find, option, press, add, quantity, cart } = await open('linen-shirt');
    await press(option('M'));
    await quantity(text);

    await press(add());

    const field = find('#order-quantity');
    expect(find('#order-quantity-error').textContent.trim()).toBe(QUANTITY_ERROR);
    expect(field.getAttribute('aria-describedby')).toBe('order-quantity-error');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
    expect(cart()).toEqual([]);
  });

  it('has the region say its error when Enter submits from the field, where focus stays', async () => {
    const { find, option, press, quantity, settle, announced } = await open('linen-shirt');
    await press(option('M'));
    await quantity('11');
    const field = find<HTMLInputElement>('#order-quantity');
    field.focus();

    find<HTMLFormElement>('form').requestSubmit();
    await settle();

    expect(document.activeElement).toBe(field);
    expect(announced()).toBe(QUANTITY_ERROR);
  });

  it('takes 10', async () => {
    const { option, press, add, quantity, cart } = await open('linen-shirt');
    await press(option('M'));
    await quantity('10');

    await press(add());

    expect(cart().map((line) => line.quantity)).toEqual([10]);
  });
});

describe('"Add to cart"', () => {
  it('adds the line, says so in the status region and shows it', async () => {
    const { find, option, press, add, quantity, announced } = await open('linen-shirt');
    await press(option('M'));
    await quantity('2');

    await press(add());

    expect(announced()).toBe('Added to the cart: Linen shirt, size M, quantity 2');
    expect(find('.added').textContent).toContain(
      'Added to the cart: Linen shirt, size M, quantity 2.',
    );
    expect(find('.added a').getAttribute('href')).toBe('/cart');
    expect(document.activeElement).toBe(add());
  });

  it('says it again for the same line, and the cart adds the quantities', async () => {
    const { option, press, add, cart, region } = await open('linen-shirt').then((opened) => ({
      ...opened,
      region: opened.find('[role="status"]'),
    }));
    await press(option('M'));
    await press(add());
    const texts: string[] = [];
    new MutationObserver(() => texts.push(region.textContent.trim())).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    await press(add());
    await vi.waitFor(() => {
      expect(texts.at(-1)).toBe('Added to the cart: Linen shirt, size M, quantity 1');
    });

    expect(cart().map((line) => line.quantity)).toEqual([2]);
  });
});

describe('the tabs', () => {
  it('show the first panel, each tab tied to its panel by id', async () => {
    const { find, all } = await open('linen-shirt');

    const list = find('[role="tablist"]');
    expect(find(`#${list.getAttribute('aria-labelledby') ?? ''}`).textContent.trim()).toBe(
      'Product information',
    );
    const tabs = all('[role="tab"]');
    expect(tabs.map((tab) => tab.textContent.trim())).toEqual([
      'Details',
      'Care',
      'Delivery and returns',
    ]);
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    for (const tab of tabs) {
      const panel = find(`#${tab.getAttribute('aria-controls') ?? ''}`);
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    }
    const shown = find('#panel-details');
    expect(shown.hasAttribute('inert')).toBe(false);
    // Tab reaches the shown panel, which holds nothing focusable.
    expect(shown.getAttribute('tabindex')).toBe('0');
    expect(shown.textContent).toContain('Tops');
    expect(find('#panel-care').hasAttribute('inert')).toBe(true);
  });

  it('move with the arrow keys, Home and End, and show the panel of the tab', async () => {
    const { find, key } = await open('linen-shirt');
    find('#tab-details').focus();

    await key('ArrowRight');

    expect(document.activeElement).toBe(find('#tab-care'));
    expect(find('#tab-care').getAttribute('aria-selected')).toBe('true');
    expect(find('#panel-care').hasAttribute('inert')).toBe(false);
    expect(find('#panel-care').textContent).toContain('Machine wash at 30 °C');
    expect(find('#panel-details').hasAttribute('inert')).toBe(true);

    await key('End');
    expect(document.activeElement).toBe(find('#tab-delivery'));
    expect(find('#panel-delivery').textContent).toContain('Returns are free within 30 days');

    await key('ArrowRight');
    expect(document.activeElement).toBe(find('#tab-details'));

    await key('ArrowLeft');
    await key('Home');
    expect(document.activeElement).toBe(find('#tab-details'));
    expect(find('#panel-details').hasAttribute('inert')).toBe(false);
  });
});

describe('the size guide', () => {
  it('is a closed disclosure, whose table has a caption and headers for columns and rows', async () => {
    const { find, all } = await open('leather-belt');

    const guide = find<HTMLDetailsElement>('details');
    expect(guide.open).toBe(false);
    expect(find('details > summary').textContent.trim()).toBe('Size guide');
    expect(find('details caption').textContent.trim()).toBe(
      'Waist and belt length, in centimeters',
    );
    expect(all('details th[scope="col"]').map((th) => th.textContent.trim())).toEqual([
      'Size',
      'Waist',
      'Belt length',
    ]);
    expect(all('details th[scope="row"]').map((th) => th.textContent.trim())).toEqual([
      'S',
      'M',
      'L',
    ]);
  });

  it('opens and closes from its summary', async () => {
    const { find, press } = await open('leather-boots');
    const guide = find<HTMLDetailsElement>('details');

    await press(find('summary'));
    expect(guide.open).toBe(true);

    await press(find('summary'));
    expect(guide.open).toBe(false);
  });

  it('is not there for a product in one size', async () => {
    const { page } = await open('wool-scarf');

    expect(page.querySelector('details')).toBeNull();
  });
});
