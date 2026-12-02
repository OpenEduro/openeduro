// @ts-check

/** Attributes whose text is shown to (or read out for) the user. */
const TEXT_ATTRIBUTES = new Set([
  'children',
  'alt',
  'title',
  'placeholder',
  'label',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
]);

/** Texts that are never translated. */
const ALLOWED_TEXTS = new Set(['OpenEduro']);

const HAS_LETTER = /\p{L}/u;

/**
 * User-facing text must come from i18n messages (CLAUDE.md, invariant 7). Reports JSX text, string literals rendered
 * in JSX and literal values of text attributes, when they contain a letter and are not on the allow list.
 * @type {import('eslint').Rule.RuleModule}
 */
const rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow hard-coded user-facing text in JSX' },
    messages: {
      literal:
        'User-facing text must come from i18n messages (t()), not a literal: "{{text}}" (CLAUDE.md, invariant 7).',
    },
    schema: [],
  },
  create(context) {
    /** @param {import('eslint').Rule.Node} node @param {string} text */
    const check = (node, text) => {
      const trimmed = text.trim();
      if (HAS_LETTER.test(trimmed) && !ALLOWED_TEXTS.has(trimmed)) {
        context.report({ node, messageId: 'literal', data: { text: trimmed.slice(0, 40) } });
      }
    };
    /**
     * Checks an expression that ends up as rendered text: string and template literals, and the branches of
     * conditional and logical expressions.
     * @param {any} expression
     */
    const checkExpression = (expression) => {
      if (!expression) return;
      if (expression.type === 'Literal' && typeof expression.value === 'string') {
        check(expression, expression.value);
      } else if (expression.type === 'TemplateLiteral') {
        check(
          expression,
          expression.quasis.map((/** @type {any} */ q) => q.value.cooked ?? '').join(' '),
        );
      } else if (expression.type === 'ConditionalExpression') {
        checkExpression(expression.consequent);
        checkExpression(expression.alternate);
      } else if (expression.type === 'LogicalExpression') {
        checkExpression(expression.right);
      }
    };
    return {
      /** @param {any} node */
      JSXText(node) {
        check(node, node.value);
      },
      /** @param {any} node */
      'JSXElement > JSXExpressionContainer, JSXFragment > JSXExpressionContainer'(node) {
        checkExpression(node.expression);
      },
      /** @param {any} node */
      JSXAttribute(node) {
        const name = node.name?.name;
        const value = node.value;
        if (typeof name !== 'string' || !TEXT_ATTRIBUTES.has(name) || !value) return;
        if (value.type === 'Literal' && typeof value.value === 'string') check(node, value.value);
        if (value.type === 'JSXExpressionContainer') checkExpression(value.expression);
      },
    };
  },
};

export default rule;
