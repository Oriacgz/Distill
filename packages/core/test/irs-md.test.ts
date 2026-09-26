import { describe, expect, it } from 'vitest';

import { exportIrsMarkdown } from '../src/export/irs-md.ts';

const XML = [
  '<SYSTEM_MEMORY_FILE version="1">',
  '  <global_constraints>',
  '    <rule id="RULE_x">The API must have rate limiting.</rule>',
  '  </global_constraints>',
  '</SYSTEM_MEMORY_FILE>',
].join('\n');

describe('Phase A: IRS output as a first-class Markdown export', () => {
  it('wraps the compacted XML in a fenced block under an H1 title', () => {
    const md = exportIrsMarkdown(XML, 'Golden conversation');
    expect(md.startsWith('# Golden conversation\n\n')).toBe(true);
    expect(md).toContain('```xml\n<SYSTEM_MEMORY_FILE version="1">');
    expect(md).toContain('The API must have rate limiting.');
  });

  it('footer token estimate is ceil(chars / 4) over the raw XML', () => {
    const md = exportIrsMarkdown(XML, 'T');
    const footer = Number(/_~(\d+) tokens/.exec(md)?.[1] ?? -1);
    expect(footer).toBe(Math.ceil(XML.length / 4));
    expect(footer).toBeGreaterThan(0);
  });

  it('is deterministic for identical input', () => {
    expect(exportIrsMarkdown(XML, 'T')).toBe(exportIrsMarkdown(XML, 'T'));
  });

  it('embeds unusual XML content verbatim (the IRS engine emits no backticks)', () => {
    const tricky = '<rule id="r">escape ]]> sequences &amp; special chars</rule>';
    const md = exportIrsMarkdown(tricky, 'T');
    expect(md).toContain('escape ]]> sequences &amp; special chars');
  });
});
