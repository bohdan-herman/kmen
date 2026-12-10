#!/usr/bin/env node
// Quick look: node quick.mjs <account> <width> <theme> <name>=<path> …
import { shoot, readMeta, closeBrowser, flush } from './lib.mjs';

const [account, width, theme, ...pairs] = process.argv.slice(2);
const { orgId } = readMeta();
for (const pair of pairs) {
  const [name, p] = pair.split('=');
  const path = p.replace('{org}', `/app/${orgId}`);
  await shoot({ name, path, account: account === 'anon' ? undefined : account, widths: [Number(width)], themes: [theme], fullPage: process.env.FULL === '1' });
}
flush('quick');
await closeBrowser();
