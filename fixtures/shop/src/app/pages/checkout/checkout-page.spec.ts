import { type HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { App } from '../../app';
import { routes } from '../../app.routes';
import { CartStore } from '../../cart/cart-store';
import { MOCK_MODE, mockApiInterceptor, type MockMode, ORDER_NUMBER } from '../../data/mock-api';

/** The shell at `/checkout`, with the mock API in `mode`, after any of `interceptors`. */
async function open(mode: MockMode = 'cart', interceptors: HttpInterceptorFn[] = []) {
  TestBed.configureTestingModule({
    imports: [App],
    providers: [
      provideRouter(routes, withComponentInputBinding()),
      provideHttpClient(withInterceptors([...interceptors, mockApiInterceptor])),
      { provide: MOCK_MODE, useValue: mode },
    ],
  });
  const fixture = TestBed.createComponent(App);
  const router = TestBed.inject(Router);
  fixture.detectChanges();
  await router.navigateByUrl('/checkout');
  if (mode === 'loading') {
    fixture.detectChanges();
    fixture.detectChanges();
  } else {
    await fixture.whenStable();
  }
  const page = fixture.nativeElement as HTMLElement;
  const settle = () => fixture.whenStable();
  const find = <T extends HTMLElement = HTMLElement>(selector: string): T => {
    const element = page.querySelector<T>(selector);
    if (element === null) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
  /** Types or chooses a value in a field, and leaves it, as the user does with Tab. */
  const fill = async (id: string, value: string) => {
    const control = find<HTMLInputElement | HTMLSelectElement>(`#checkout-${id}`);
    control.focus();
    control.value = value;
    control.dispatchEvent(new Event('input'));
    control.dispatchEvent(new Event('change'));
    control.dispatchEvent(new FocusEvent('blur'));
    await settle();
  };
  const submit = async () => {
    const button = find<HTMLButtonElement>('button[type="submit"]');
    button.focus();
    button.click();
    await settle();
  };
  /** Fills every field of the shipping address and the email with good values. */
  const fillAll = async () => {
    await fill('email', 'someone@example.com');
    await fill('shipping-name', 'Ana Test');
    await fill('shipping-line1', '1 Main Street');
    await fill('shipping-city', 'Dublin');
    await fill('shipping-postalCode', 'D02 X285');
    await fill('shipping-country', 'IE');
  };
  return {
    page,
    router,
    settle,
    find,
    all,
    fill,
    fillAll,
    submit,
    cart: TestBed.inject(CartStore),
    announced: () => find('[role="status"]').textContent.trim(),
  };
}

const text = (element: Element | null | undefined) =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the checkout page', () => {
  it('says that the cart is empty, with a link to the catalog, and shows no form', async () => {
    const { page, find } = await open('data');

    expect(text(find('.empty'))).toBe('Your cart is empty. Go to the catalog.');
    expect(find('.empty a').getAttribute('href')).toBe('/catalog');
    expect(page.querySelector('form')).toBeNull();
  });

  it('says that the cart loads, and that it could not be loaded', async () => {
    const loading = await open('loading');
    expect(loading.find('.message').textContent.trim()).toBe('Loading cart…');
    expect(loading.page.querySelector('form')).toBeNull();
    TestBed.resetTestingModule();

    const failed = await open('error');
    expect(failed.find('[role="alert"]').textContent).toContain('The cart could not be loaded.');
    expect(failed.page.querySelector('form')).toBeNull();
  });

  it('sums up the order: its lines, subtotal, delivery and total, which express delivery changes', async () => {
    const { all, page, settle } = await open();

    expect(all('.lines li').map(text)).toEqual([
      'Linen shirt, size M, quantity 1: €39.00',
      'Leather boots, size 42, quantity 1: €129.00',
      'Wool scarf, quantity 2: €50.00',
    ]);
    expect(all('.totals dt, .totals dd').map(text)).toEqual([
      'Subtotal',
      '€218.00',
      'Delivery',
      'Free',
      'Total',
      '€218.00',
    ]);

    const express = page.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1];
    express?.click();
    await settle();

    expect(all('.totals dd').map(text)).toEqual(['€218.00', '€9.00', '€227.00']);
  });

  it('groups the fields in fieldsets with legends, and says how the order is paid', async () => {
    const { all, find } = await open();

    expect(all('legend').map(text)).toEqual([
      'Contact',
      'Shipping address',
      'Billing address',
      'Delivery',
    ]);
    expect(all('input[type="radio"]').map((radio) => text(radio.closest('label')))).toEqual([
      'Standard, 2 to 4 working days: free',
      'Express, the next working day: €9.00',
    ]);
    expect(text(find('.payment'))).toBe('You pay on delivery: the shop takes no card details.');
  });

  it('gives every personal field its autocomplete token, billing ones in the billing section', async () => {
    const { all, page, settle } = await open();
    page.querySelector<HTMLInputElement>('#checkout-sameAsShipping')?.click();
    await settle();

    const tokens = Object.fromEntries(
      all('[autocomplete]').map((control) => [control.id, control.getAttribute('autocomplete')]),
    );
    expect(tokens).toEqual({
      'checkout-email': 'email',
      'checkout-shipping-name': 'shipping name',
      'checkout-shipping-line1': 'shipping address-line1',
      'checkout-shipping-city': 'shipping address-level2',
      'checkout-shipping-postalCode': 'shipping postal-code',
      'checkout-shipping-country': 'shipping country',
      'checkout-billing-name': 'billing name',
      'checkout-billing-line1': 'billing address-line1',
      'checkout-billing-city': 'billing address-level2',
      'checkout-billing-postalCode': 'billing postal-code',
      'checkout-billing-country': 'billing country',
    });
  });

  it('has no id that ends in a hyphen and digits, which a finding would take for a counter', async () => {
    const { all, submit } = await open();
    await submit();

    expect(all('main [id]').filter((element) => /-\d+$/.test(element.id))).toEqual([]);
  });
});

describe('errors', () => {
  it('show nothing before a field is touched', async () => {
    const { page } = await open();

    expect(page.querySelectorAll('.error')).toHaveLength(0);
    expect(page.querySelector('[aria-invalid]')).toBeNull();
    expect(page.querySelector('.summary')).toBeNull();
  });

  it.each([
    ['email', 'someone@', 'Enter an email address in the right format, such as name@example.com.'],
    ['email', '', 'Enter your email address.'],
    [
      'shipping-postalCode',
      '!!',
      'Shipping address: enter a postal code of 3 to 10 letters, digits, spaces or hyphens.',
    ],
    ['shipping-postalCode', '', 'Shipping address: enter the postal code.'],
  ])('refuse %s with %j once the field is left, tied to it', async (id, value, message) => {
    const { fill, find } = await open();

    await fill(id, value);

    const control = find(`#checkout-${id}`);
    expect(find(`#checkout-${id}-error`).textContent.trim()).toBe(message);
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-describedby')).toContain(`checkout-${id}-error`);
  });

  it('take good values: an email, and a postal code with a space', async () => {
    const { fill, find } = await open();

    await fill('email', 'someone@example.com');
    await fill('shipping-postalCode', 'D02 X285');

    expect(find('#checkout-email').hasAttribute('aria-invalid')).toBe(false);
    expect(find('#checkout-shipping-postalCode').hasAttribute('aria-invalid')).toBe(false);
  });
});

describe('a submission with errors', () => {
  it('shows a summary with a link per error, and moves focus to its heading', async () => {
    const { find, all, submit, cart, announced } = await open();

    await submit();

    const heading = find('#error-summary-heading');
    expect(text(heading)).toBe('There is a problem with 6 fields');
    expect(document.activeElement).toBe(heading);
    expect(all('.summary a').map((link) => [text(link), link.getAttribute('href')])).toEqual([
      ['Enter your email address.', '#checkout-email'],
      ['Shipping address: enter a full name.', '#checkout-shipping-name'],
      ['Shipping address: enter the street address.', '#checkout-shipping-line1'],
      ['Shipping address: enter the city.', '#checkout-shipping-city'],
      ['Shipping address: enter the postal code.', '#checkout-shipping-postalCode'],
      ['Shipping address: choose a country.', '#checkout-shipping-country'],
    ]);
    expect(all('[aria-invalid="true"]')).toHaveLength(6);
    expect(cart.lines()).toHaveLength(3);
    // Focus on the summary says it: the status region does not say it again.
    expect(announced()).toBe('');
  });

  it('moves focus to the field of a link, and stays on the page', async () => {
    const { find, all, submit, router } = await open();
    await submit();
    const link = all('.summary a')[3];
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });

    link?.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(router.url).toBe('/checkout');
    expect(document.activeElement).toBe(find('#checkout-shipping-city'));
  });

  it('keeps in its summary only the errors that remain, and goes once none does', async () => {
    const { page, all, fill, submit, fillAll } = await open();
    await submit();

    await fill('email', 'someone@example.com');
    expect(all('.summary a')).toHaveLength(5);

    await fillAll();
    expect(page.querySelector('.summary')).toBeNull();
  });
});

describe('the billing address', () => {
  it('is the shipping address by default, with no fields of its own', async () => {
    const { find, page } = await open();

    expect(find<HTMLInputElement>('#checkout-sameAsShipping').checked).toBe(true);
    expect(text(find('label[for="checkout-sameAsShipping"]'))).toBe('Same as shipping address');
    expect(page.querySelector('#checkout-billing-name')).toBeNull();
  });

  it('shows its fields filled with the shipping address once unchecked, asking nothing again', async () => {
    const { find, fillAll, settle } = await open();
    await fillAll();

    find('#checkout-sameAsShipping').click();
    await settle();

    const values = ['name', 'line1', 'city', 'postalCode', 'country'].map(
      (field) => find<HTMLInputElement>(`#checkout-billing-${field}`).value,
    );
    expect(values).toEqual(['Ana Test', '1 Main Street', 'Dublin', 'D02 X285', 'IE']);
  });

  it('keeps a billing field that the user changed when the box is checked and unchecked again', async () => {
    const { find, fillAll, fill, settle } = await open();
    await fillAll();
    find('#checkout-sameAsShipping').click();
    await settle();
    await fill('billing-name', 'Billing Person');

    find('#checkout-sameAsShipping').click();
    await settle();
    await fill('shipping-city', 'Cork');
    find('#checkout-sameAsShipping').click();
    await settle();

    // The changed name stays; the fields left alone follow the shipping address.
    expect(find<HTMLInputElement>('#checkout-billing-name').value).toBe('Billing Person');
    expect(find<HTMLInputElement>('#checkout-billing-city').value).toBe('Cork');
  });

  it('has errors of its own when its fields are emptied', async () => {
    const { find, all, fillAll, fill, settle, submit } = await open();
    await fillAll();
    find('#checkout-sameAsShipping').click();
    await settle();

    await fill('billing-city', '');
    await submit();

    expect(all('.summary a').map(text)).toEqual(['Billing address: enter the city.']);
  });
});

describe('placing the order', () => {
  it('sends it, empties the cart, and shows its number, with focus on the heading', async () => {
    const sent: unknown[] = [];
    const record: HttpInterceptorFn = (request, next) => {
      if (request.method === 'POST') sent.push({ url: request.url, body: request.body });
      return next(request);
    };
    const { find, page, fillAll, submit, cart, announced } = await open('cart', [record]);
    await fillAll();

    await submit();

    expect(sent).toEqual([
      {
        url: '/api/orders',
        body: expect.objectContaining({
          email: 'someone@example.com',
          delivery: 'standard',
          billing: expect.objectContaining({ city: 'Dublin', country: 'IE' }) as unknown,
        }) as unknown,
      },
    ]);
    expect(cart.lines()).toEqual([]);
    const heading = find('#confirmation-heading');
    expect(text(heading)).toBe('Thank you for your order');
    expect(document.activeElement).toBe(heading);
    expect(text(find('.confirmation'))).toContain(`Your order number is ${ORDER_NUMBER}.`);
    expect(page.querySelector('form')).toBeNull();
    expect(announced()).toBe(`Order ${ORDER_NUMBER} placed. You pay on delivery.`);
  });

  it('says so in an alert when the order cannot be sent, and keeps the form and the cart', async () => {
    const { find, page, fillAll, submit, cart } = await open('order-error');
    await fillAll();

    await submit();

    expect(find('[role="alert"]').textContent.trim()).toBe(
      'The order could not be sent. Try again.',
    );
    expect(page.querySelector('form')).not.toBeNull();
    expect(cart.lines()).toHaveLength(3);
  });
});
