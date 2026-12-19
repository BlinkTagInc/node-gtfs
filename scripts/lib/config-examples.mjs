import { resolveGtfsConfig } from '../../src/config/resolver.ts';
import { parseMarkdown } from './documentation.mjs';

export function validateConfigExample(value, location) {
  // Partial examples are completed only with required context, never by removing keys.
  let input = value;
  if (Object.hasOwn(value, 'feedId')) {
    input = {
      extensions: ['gtfs-realtime'],
      sources: [{ realtime: { feeds: [value] } }],
    };
  }
  if (Object.hasOwn(value, 'path') || Object.hasOwn(value, 'url')) {
    if (!Object.hasOwn(value, 'feedId')) {
      input = { sources: [{ schedule: value }] };
    }
  } else if (Object.hasOwn(value, 'schedule')) {
    input = { sources: [value] };
  }
  input = { database: { path: './transit.sqlite' }, ...input };
  try {
    resolveGtfsConfig(input, {
      format: 'json',
      operation: input.extensions === 'auto' ? 'import' : 'instance',
    });
  } catch (error) {
    throw new Error(`${location}: invalid documented configuration`, {
      cause: error,
    });
  }
}

export function checkConfigExamples(contents, filename) {
  let examples = 0;
  for (const block of parseMarkdown(contents).codeBlocks) {
    if (block.language === 'json' && !block.options.includes('legacy')) {
      validateConfigExample(
        JSON.parse(block.code),
        `${filename}:${block.line}`,
      );
      examples += 1;
    }
  }
  return examples;
}
