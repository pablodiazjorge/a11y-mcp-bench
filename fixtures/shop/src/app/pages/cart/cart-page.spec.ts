import { Location } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router, TitleStrategy, withComponentInputBinding } from '@angular/router';
import { App } from '../../app';
import { routes } from '../../app.routes';
import { CartStore, QUANTITY_ERROR } from '../../cart/cart-store';
import { MOCK_MODE, mockApiInterceptor, type MockMode } from '../../data/mock-api';
import { ShopTitleStrategy } from '../../shell/shop-title-strategy';

/** The shell at `url`, with the mock API in `mode`. */
async function open(url: string, mode: MockMode = 'cart') {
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
  // As at the app's bootstrap, the shell renders before the first navigation, and the router
  // follows Back and Forward.
  fixture.detectChanges();
  router.setUpLocationChangeListener();
  await router.navigateByUrl(url);
  if (mode === 'loading') {
    // A request that never ends keeps the app from being stable, so the state is read at once.
    fixture.detectChanges();
    fixture.detectChanges();
  } else {
    await fixture.whenStable();
  }
  const page = fixture.nativeElement as HTMLElement;
  const settle = () => fixture.whenStable();
  const find = <T extends Element = HTMLElement>(selector: string): T => {
    const element = page.querySelector<T>(selector);
    if (element === null) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
  return {
    page,
    router,
    fixture,
    settle,
    find,
    all,
    cart: TestBed.inject(CartStore),
    announced: () => find('[role="status"]').textContent.trim(),
    /** The dialog, in the CDK's overlay, outside the shell. */
    dialog: () => document.querySelector<HTMLElement>('[role="dialog"]'),
    quantity: (id: string) => find<HTMLInputElement>(`#${id}-quantity`),
    /** Commits a value in a quantity field, as leaving it or pressing Enter does. */
    change: async (id: string, text: string) => {
      const field = find<HTMLInputElement>(`#${id}-quantity`);
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event('input'));
      field.dispatchEvent(new Event('change'));
      await settle();
    },
    press: async (element: HTMLElement) => {
      element.focus();
      element.click();
      await settle();
    },
  };
}

/** The accessible name of an element, from its text, as a screen reader joins it. */
const nameOf = (element: Element | null | undefined) =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the cart page', () => {
  it('says that the cart is empty, with a link to the catalog', async () => {
    const { page, find } = await open('/cart', 'data');

    expect(find('h1').textContent.trim()).toBe('Cart');
    expect(nameOf(find('.empty'))).toBe('Your cart is empty. Go to the catalog.');
    expect(find('.empty a').getAttribute('href')).toBe('/catalog');
    expect(page.querySelector('.lines')).toBeNull();
    expect(page.querySelector('.checkout')).toBeNull();
  });

  it('lists its lines, each with its link, size, quantity, price and Remove button', async () => {
    const { all, find } = await open('/cart');

    const lines = all('.line');
    expect(lines).toHaveLength(3);
    const [shirt, , scarf] = lines;
    expect(shirt?.querySelector('a')?.getAttribute('href')).toBe('/product/linen-shirt');
    expect(nameOf(shirt?.querySelector('.name'))).toBe('Linen shirt');
    expect(nameOf(shirt?.querySelector('.size'))).toBe('Size M');
    expect(nameOf(scarf?.querySelector('.size'))).toBe('One size');
    const field = find<HTMLInputElement>('#linen-shirt-m-quantity');
    expect(nameOf(find('label[for="linen-shirt-m-quantity"]'))).toBe(
      'Quantity of Linen shirt, size M',
    );
    expect([field.type, field.min, field.max, field.value]).toEqual(['number', '1', '10', '1']);
    expect(nameOf(scarf?.querySelector('.price'))).toBe('€50.00');
    expect(lines.map((line) => nameOf(line.querySelector('button')))).toEqual([
      'Remove Linen shirt, size M',
      'Remove Leather boots, size 42',
      'Remove Wool scarf',
    ]);
    expect(nameOf(find('.subtotal'))).toBe('Subtotal (4 items): €218.00');
    expect(find('.checkout').getAttribute('href')).toBe('/checkout');
  });

  it('has no id that ends in a hyphen and digits, which a finding would take for a counter', async () => {
    const { all } = await open('/cart');

    const ids = all('main [id]').map((element) => element.id);
    expect(ids).toContain('leather-boots-42-quantity');
    expect(ids.filter((id) => /-\d+$/.test(id))).toEqual([]);
  });

  it('says that the cart loads, and that it could not be loaded', async () => {
    const loading = await open('/cart', 'loading');
    expect(loading.find('.message').textContent.trim()).toBe('Loading cart…');
    expect(loading.announced()).toBe('Loading cart…');
    TestBed.resetTestingModule();

    const failed = await open('/cart', 'error');
    expect(failed.find('[role="alert"]').textContent).toContain('The cart could not be loaded.');
    expect(failed.page.querySelector('.lines')).toBeNull();
  });
});

describe('a quantity of the cart', () => {
  it('changes the line and the subtotal, and the status region says both', async () => {
    const { change, cart, find, announced } = await open('/cart');

    await change('linen-shirt-m', '3');

    expect(cart.lines()[0]?.quantity).toBe(3);
    expect(nameOf(find('.subtotal'))).toBe('Subtotal (6 items): €296.00');
    expect(announced()).toBe('Quantity of Linen shirt, size M: 3. Subtotal: €296.00');
  });

  it.each(['0', '11', '1.5', ''])(
    'refuses %j with an error tied to the field, and keeps the line',
    async (text) => {
      const { change, cart, quantity, find, announced } = await open('/cart');

      await change('linen-shirt-m', text);

      const field = quantity('linen-shirt-m');
      expect(find('#linen-shirt-m-quantity-error').textContent.trim()).toBe(QUANTITY_ERROR);
      expect(field.getAttribute('aria-describedby')).toBe('linen-shirt-m-quantity-error');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(cart.lines()[0]?.quantity).toBe(1);
      expect(announced()).toBe(`Quantity of Linen shirt, size M: ${QUANTITY_ERROR}`);
    },
  );

  it('loses its error once its value is good', async () => {
    const { change, page, quantity } = await open('/cart');
    await change('linen-shirt-m', '11');

    await change('linen-shirt-m', '10');

    expect(page.querySelector('#linen-shirt-m-quantity-error')).toBeNull();
    expect(quantity('linen-shirt-m').hasAttribute('aria-invalid')).toBe(false);
  });
});

describe('removing a line', () => {
  const remove = (all: (selector: string) => HTMLElement[], index: number) => {
    const button = all('.remove')[index];
    if (button === undefined) throw new Error(`no Remove button ${String(index)}`);
    return button;
  };

  it('moves focus to the quantity of the line that takes its place, and says the subtotal', async () => {
    const { all, press, quantity, announced } = await open('/cart');

    await press(remove(all, 0));

    expect(all('.line')).toHaveLength(2);
    expect(document.activeElement).toBe(quantity('leather-boots-42'));
    expect(announced()).toBe('Removed Linen shirt, size M. Subtotal: €179.00');
  });

  it('moves focus to the quantity of the line before, when the last line goes', async () => {
    const { all, press, quantity, announced } = await open('/cart');

    await press(remove(all, 2));

    expect(document.activeElement).toBe(quantity('leather-boots-42'));
    expect(announced()).toBe('Removed Wool scarf. Subtotal: €168.00');
  });

  it('moves focus to the heading when the cart empties, and says so', async () => {
    const { all, press, find, announced } = await open('/cart');

    for (let left = 3; left > 0; left--) await press(remove(all, 0));

    expect(document.activeElement).toBe(find('h1'));
    expect(find('.empty')).toBeTruthy();
    expect(announced()).toBe('Removed Wool scarf. Your cart is empty.');
  });
});

describe('the cart dialog', () => {
  it('opens on /cart/added over the cart, named by its heading and described by the line', async () => {
    const { page, dialog, find } = await open('/cart/added');

    const container = dialog();
    expect(container?.getAttribute('aria-modal')).toBe('true');
    const heading = document.getElementById(container?.getAttribute('aria-labelledby') ?? '');
    expect(heading?.textContent.trim()).toBe('Added to the cart');
    const line = document.getElementById(container?.getAttribute('aria-describedby') ?? '');
    expect(line?.textContent.trim()).toBe('Wool scarf, quantity 2');
    expect(container?.querySelector('app-cart-added-dialog')).toBeTruthy();
    expect(TestBed.inject(Title).getTitle()).toBe('Added to the cart - Shop');
    // The cart is behind it, hidden from screen readers.
    expect(find('h1').textContent.trim()).toBe('Cart');
    expect(page.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('offers to go on shopping or to checkout', async () => {
    const { dialog } = await open('/cart/added');

    const links = [...(dialog()?.querySelectorAll('a') ?? [])];
    expect(links.map((link) => [nameOf(link), link.getAttribute('href')])).toEqual([
      ['Continue shopping', '/catalog'],
      ['Go to checkout', '/checkout'],
    ]);
  });

  it('takes focus, from a link inside the app too, and the heading behind it never has it', async () => {
    const { router, settle, dialog } = await open('/cart');
    document.querySelector<HTMLElement>('.checkout')?.focus();
    const focused: Element[] = [];
    const record = (event: FocusEvent) => {
      if (event.target instanceof Element) focused.push(event.target);
    };
    document.addEventListener('focusin', record);

    try {
      await router.navigateByUrl('/cart/added');
      await settle();
    } finally {
      document.removeEventListener('focusin', record);
    }

    expect(dialog()?.contains(document.activeElement)).toBe(true);
    expect(focused.map((element) => element.tagName)).not.toContain('H1');
  });

  it('goes to /cart on Escape, and focus goes to the cart heading', async () => {
    const { page, router, settle, dialog, find } = await open('/cart/added');

    dialog()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(router.url).toBe('/cart');
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(find('h1'));
    expect(page.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('goes to /cart from its close button', async () => {
    const { router, dialog, press } = await open('/cart/added');
    const close = dialog()?.querySelector<HTMLButtonElement>('button');
    if (close === null || close === undefined) throw new Error('no close button');
    expect(nameOf(close)).toBe('Close');

    await press(close);

    expect(router.url).toBe('/cart');
    expect(dialog()).toBeNull();
  });

  it('goes to /cart on a click outside it', async () => {
    const { router, settle, dialog } = await open('/cart/added');
    const backdrop = document.querySelector<HTMLElement>('.cdk-overlay-backdrop');

    backdrop?.click();
    await settle();

    expect(backdrop).not.toBeNull();
    expect(router.url).toBe('/cart');
    expect(dialog()).toBeNull();
  });

  it('goes to the cart in its place over an empty cart, with nothing added to show', async () => {
    const { router, find, dialog } = await open('/cart/added', 'data');

    expect(router.url).toBe('/cart');
    expect(dialog()).toBeNull();
    expect(nameOf(find('.empty'))).toBe('Your cart is empty. Go to the catalog.');
  });

  it('goes to the cart in its place when the cart could not be loaded', async () => {
    const { router, find, dialog } = await open('/cart/added', 'error');

    expect(router.url).toBe('/cart');
    expect(dialog()).toBeNull();
    expect(find('[role="alert"]').textContent).toContain('The cart could not be loaded.');
  });

  it('waits for the cart, which says that it loads behind', async () => {
    const { router, find, dialog } = await open('/cart/added', 'loading');

    expect(router.url).toBe('/cart/added');
    expect(dialog()).toBeNull();
    expect(find('.message').textContent.trim()).toBe('Loading cart…');
  });

  it('closes when the route goes, as a link of the dialog or Back leaves it', async () => {
    const { router, settle, dialog } = await open('/cart/added');

    await router.navigateByUrl('/catalog');
    await settle();

    expect(dialog()).toBeNull();
  });

  it('closes on Back, to the page before it', async () => {
    const { router, settle, dialog } = await open('/cart');
    await router.navigateByUrl('/cart/added');
    await settle();

    TestBed.inject(Location).back();
    await vi.waitFor(() => {
      expect(router.url).toBe('/cart');
    });
    await settle();

    expect(dialog()).toBeNull();
  });
});
