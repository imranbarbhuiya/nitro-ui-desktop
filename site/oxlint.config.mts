import common from '@imranbarbhuiya/oxc-config/common';
import edge from '@imranbarbhuiya/oxc-config/edge';
import module from '@imranbarbhuiya/oxc-config/module';
import node from '@imranbarbhuiya/oxc-config/node';
import react from '@imranbarbhuiya/oxc-config/react';
import typescript from '@imranbarbhuiya/oxc-config/typescript';
import { defineConfig } from 'oxlint';

export default defineConfig({
	extends: [common, node, typescript, module, react, edge],
	ignorePatterns: ['dist/**', '.wrangler/**', '.tanstack/**', 'node_modules/**', 'mockups/**', 'src/routeTree.gen.ts'],
	env: {
		node: true,
		browser: true,
	},
	options: {
		typeAware: true,
	},
	settings: {
		react: {
			version: '19.3.1',
		},
	},
});
