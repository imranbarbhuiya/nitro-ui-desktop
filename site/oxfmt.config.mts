import config from '@imranbarbhuiya/oxc-config/oxfmt';
import { defineConfig } from 'oxfmt';

export default defineConfig({
	...config,
	ignorePatterns: ['dist', '.wrangler', '.tanstack', 'mockups', 'src/routeTree.gen.ts'],
});
