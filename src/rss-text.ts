export function escapeBareRssAmpersands(xml: string) {
  return xml.replace(
    /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|&(?!(?:amp|apos|gt|lt|quot|#\d+|#x[\da-fA-F]+);)/g,
    (token) => (token === "&" ? "&amp;" : token),
  );
}
