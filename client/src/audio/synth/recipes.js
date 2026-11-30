// The recipes for the tests, the tools and the dev pages (never the game: the client holds no recipe).
// A bank or an engine that synthesises what has no files, as the dev tools and Node hear it.

import { createBank } from '../bank.js';
import { buildCatalogue } from './catalogue.js';

/** The catalogue with its recipes (buildCatalogue), built once. */
let cached = null;
export function recipes() {
  cached ||= buildCatalogue();
  return cached;
}

/** A bank with the recipes (createBank's options otherwise). */
export function createRecipeBank(opts = {}) {
  return createBank({ ...opts, recipes: recipes() });
}
