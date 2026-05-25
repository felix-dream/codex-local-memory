#!/usr/bin/env node
import { inferMemoryClaim, parseArgs, readStdinIfPiped } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const text = args.text || args._.join(" ") || readStdinIfPiped();

if (!text) {
  console.error("Usage: node tools/memory_normalize.mjs \"记住：...\"");
  process.exit(1);
}

const result = inferMemoryClaim(text, {
  tags: args.tags ? String(args.tags).split(",").map((tag) => tag.trim()).filter(Boolean) : [],
});

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`text: ${result.normalized_text}`);
  console.log(`type: ${result.type}`);
  console.log(`scope: ${result.scope}`);
  console.log(`claim_key: ${result.claim_key}`);
  console.log(`value: ${result.value}`);
  console.log(`polarity: ${result.polarity}`);
  console.log(`correction: ${result.correction}`);
}
