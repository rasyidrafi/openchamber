import { defineRule } from '@oxlint/plugins';
import { isTestFile, toPosix } from '../shared/scope.ts';

export const settingsConsistencyRule = defineRule({
  meta: {
    type: 'problem',
    docs: { description: 'Keep Settings scope labels and loading messages in shared components.' },
    messages: {
      picker: 'Use SettingsScopeBar for machine and project pickers so their spacing and label order match across Settings.',
      loading: 'Use SettingsLoading from shared/SettingsSection so the loading text matches Machines in every theme.',
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 't') return;
        const key = node.arguments[0];
        if (key?.type !== 'Literal' || isTestFile(context.filename)) return;
        const file = toPosix(context.filename);
        if (!file.includes('/components/sections/')) return;
        if (key.value === 'settings.scope.applying' && !file.endsWith('/shared/SettingsScopeBar.tsx')) {
          context.report({ node, messageId: 'picker' });
        }
        if (key.value !== 'common.loading' || file.endsWith('/shared/SettingsSection.tsx')) return;
        const element = node.parent.type === 'JSXExpressionContainer' && node.parent.parent;
        if (element && element.type === 'JSXElement' && element.openingElement.name.type === 'JSXIdentifier' && element.openingElement.name.name === 'p') {
          context.report({ node, messageId: 'loading' });
        }
      },
    };
  },
});
