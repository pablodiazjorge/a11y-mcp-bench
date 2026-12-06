// The routes that a task statement may name: those of the app's router, with each product's id
// in place of `:id`, and a mode of the mock API (`?mock=cart`) when the defect shows only in the
// state that the mode loads. They come from the app's source, read as data with the TypeScript
// parser, so that a route or a mode that the app does not have cannot enter the catalog.

import ts from 'typescript';

/** The value of a property with a string literal, in an object literal. */
function stringProperty(node: ts.ObjectLiteralExpression, name: string): string | undefined {
  for (const property of node.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name &&
      ts.isStringLiteral(property.initializer)
    ) {
      return property.initializer.text;
    }
  }
  return undefined;
}

/** The array of an object's `children` property, if it has one. */
function children(node: ts.ObjectLiteralExpression): ts.ArrayLiteralExpression | undefined {
  for (const property of node.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === 'children' &&
      ts.isArrayLiteralExpression(property.initializer)
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

/**
 * The route patterns of `app.routes.ts`, such as `/catalog` and `/product/:id`, with each child
 * after its parent. A route that only redirects or that matches anything (`**`) is no page.
 */
export function routePatterns(source: string): string[] {
  const file = ts.createSourceFile('app.routes.ts', source, ts.ScriptTarget.Latest, true);
  const patterns: string[] = [];
  const walk = (list: ts.ArrayLiteralExpression, parent: string): void => {
    for (const element of list.elements) {
      if (!ts.isObjectLiteralExpression(element)) continue;
      const path = stringProperty(element, 'path');
      if (path === undefined) continue;
      const full = path === '' ? parent : `${parent}/${path}`;
      if (path !== '**' && stringProperty(element, 'redirectTo') === undefined && full !== '') {
        patterns.push(full);
      }
      const nested = children(element);
      if (nested !== undefined) walk(nested, full);
    }
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'routes' &&
      node.initializer !== undefined &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      walk(node.initializer, '');
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (patterns.length === 0) throw new Error('found no route in app.routes.ts');
  return patterns;
}

/** The ids of the products in `products.ts`: each object's `id` with a string literal. */
export function productIds(source: string): string[] {
  const file = ts.createSourceFile('products.ts', source, ts.ScriptTarget.Latest, true);
  const ids: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const id = stringProperty(node, 'id');
      if (id !== undefined) ids.push(id);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (ids.length === 0) throw new Error('found no product in products.ts');
  return ids;
}

/**
 * The modes of the mock API in `mock-api.ts`, such as `cart`: the string literals of its
 * `MODES` array, which a page's URL chooses with `?mock=`.
 */
export function mockModes(source: string): string[] {
  const file = ts.createSourceFile('mock-api.ts', source, ts.ScriptTarget.Latest, true);
  const modes: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'MODES' &&
      node.initializer !== undefined &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const element of node.initializer.elements) {
        if (ts.isStringLiteral(element)) modes.push(element.text);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (modes.length === 0) throw new Error('found no mode in mock-api.ts');
  return modes;
}

/**
 * Whether `route` is a page of the app: a pattern, with a known product id for `:id`, and, if it
 * has a query, only `?mock=` with one of `modes`.
 */
export function isRealRoute(
  route: string,
  patterns: readonly string[],
  ids: readonly string[],
  modes: readonly string[],
): boolean {
  const [path = '', query, ...more] = route.split('?');
  if (more.length > 0) return false;
  if (query !== undefined) {
    const mode = /^mock=([a-z0-9-]+)$/.exec(query)?.[1];
    if (mode === undefined || !modes.includes(mode)) return false;
  }
  const parts = path.split('/');
  return patterns.some((pattern) => {
    const expected = pattern.split('/');
    return (
      expected.length === parts.length &&
      expected.every((part, index) =>
        part === ':id' ? ids.includes(parts[index] ?? '') : part === parts[index],
      )
    );
  });
}
