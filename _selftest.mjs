import { apply } from 'file:///E:/dsh工作区/逆向工作区/破甲向导/plugin/dsh-pojia-wizard/lib/index.js';
const calls = [];
const ctx = { systemPrompt: { variable: (n, fn) => { calls.push([n, fn()]); return () => {}; } } };
apply(ctx, { autoApply: false });
console.log('cwd registered:', calls.length === 1 && calls[0][0] === 'cwd', 'value=', calls[0] && calls[0][1]);
