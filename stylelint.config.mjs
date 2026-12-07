/** @type {import('stylelint').Config} */
export default {
  // Correctness only (syntax errors, unknown properties, duplicates): the parser alone fails on an unclosed block.
  extends: ['stylelint-config-recommended'],
  rules: {
    // order-of-rules heuristic: flags most component-scoped overrides in this codebase
    'no-descending-specificity': null,
  },
};
