// Midjourney reviews every word of the things to leave out on its own, so
// "modern clothes" is read as "no clothes". An item that only names a style of
// clothing can be dropped without changing the picture. A bare "clothes" asks
// for something else and is never touched here.
const STYLES = 'plain|modern|contemporary|western|casual|fashionable|trendy|futuristic|sci-fi|ornate|shiny|colorful|colourful|bright|dirty|torn|ripped|wrinkled|messy|mismatched|inconsistent';
const ITEM = new RegExp(`^(?:(?:${STYLES})\\s+)+(?:clothes|clothing)[.。]?$|^(?:现代|当代|西式|西方|时尚|休闲|未来|华丽|鲜艳|破旧|肮脏|凌乱|不一致)的?(?:衣服|衣物)[.。]?$`, 'i');

const items = text => [...String(text || '').matchAll(/[^,，、;；\n]+/g)].map(match => {
  const lead = match[0].length - match[0].trimStart().length;
  const value = match[0].trim();
  return { value, start:match.index + lead, end:match.index + lead + value.length };
});

/** Where the items that can be dropped sit in a list of things to leave out. */
export const styledClothingRanges = text => items(text).filter(item => ITEM.test(item.value)).map(({ start, end }) => [start, end]);

/** The list without those items; returned as written when there are none. */
export function withoutStyledClothing(text) {
  if (!styledClothingRanges(text).length) return String(text || '');
  return items(text).filter(item => item.value && !ITEM.test(item.value)).map(item => item.value).join(', ');
}
