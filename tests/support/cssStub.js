// One CSS stub for every suite (Tier 5.4 consolidation): client modules import their
// style sheets for side effects; under Node they are empty modules. Import this FIRST
// in a test file (before any client import) so the hook is registered before those
// modules load. `canStubCss` is false only on a Node without module.registerHooks.
import * as nodeModule from 'node:module';

export const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
