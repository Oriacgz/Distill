// CDATA helper shared by tests; the live XML synthesis lives in budget.ts
// (fitBudgetAndSynthesize), which needs mutable sections for the strategy loop.

/** Code goes in CDATA; the sequence ]]> is split so the block can never terminate early. */
export function cdata(code: string): string {
  return `<![CDATA[${code.replaceAll(']]>', ']]]]><![CDATA[>').replaceAll('\r', ']]>&#13;<![CDATA[')}]]>`;
}

export function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;').replaceAll('\r', '&#13;');
}
