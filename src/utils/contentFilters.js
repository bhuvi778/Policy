export const EMPTY_CONTENT_FILTERS = { query: '', format: 'all', language: 'all', tag: '' };
export const CONTENT_FORMATS = [
  { id: 'all', label: 'Recent', api: '' },
  { id: 'images', label: 'Banners', api: 'Banner' },
  { id: 'reels', label: 'Reels & Videos', api: 'Reel,Video' },
  { id: 'aiReels', label: 'AI Reels', api: 'AI Reels' },
  { id: 'pdfs', label: 'PDFs & Brochures', api: 'PDF,Brochure' },
  { id: 'presentations', label: 'PPTs', api: 'PPT' },
];
export const normalizeFilterText = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const idOf = value => String(typeof value === 'object' ? value?._id || value?.id || '' : value || '');
const labelOf = value => typeof value === 'object' ? value?.name || value?.label || '' : String(value || '');
const knownFormat = value => {
  const type = normalizeFilterText(value);
  if (/^(ai reels?|ai videos?|free ai videos?)$/.test(type)) return 'aiReels';
  if (/^(reels?|videos?|audio video)$/.test(type)) return 'reels';
  if (/^(pdfs?|brochures?)$/.test(type)) return 'pdfs';
  if (/^(pptx?|presentations?|powerpoint)$/.test(type)) return 'presentations';
  if (/^(banners?|images?|posters?)$/.test(type)) return 'images';
  return '';
};
export const getContentFormat = (item = {}) => {
  for (const value of [item.raw?.type, item.materialType, item.type]) {
    const type = knownFormat(value); if (type) return type;
  }
  const path = String(item.fileUrl || item.mediaUrl || item.raw?.fileUrl || '').split(/[?#]/)[0].toLowerCase();
  if (/\.pptx?$/.test(path)) return 'presentations';
  if (/\.pdf$/.test(path)) return 'pdfs';
  if (normalizeFilterText(item.section).includes('ai video')) return 'aiReels';
  if (/\.(mp4|mov|m4v|webm|m3u8)$/.test(path)) return 'reels';
  if (/\.(png|jpe?g|webp|gif)$/.test(path) || item.image) return 'images';
  return '';
};
export const getContentLanguage = (item = {}) => {
  const value = normalizeFilterText(item.language || item.raw?.language);
  if (['en', 'eng', 'english'].includes(value)) return 'english';
  if (['hi', 'hin', 'hindi', 'हिंदी', 'हिन्दी'].includes(value)) return 'hindi';
  return value;
};
export const getContentTags = (item = {}) => {
  const source = item.raw?.tags ?? item.tags ?? [];
  return (Array.isArray(source) ? source : [source]).map(labelOf).map(value => value.trim()).filter(value => value && !/^policybhandar(?:$|[-_])/i.test(value));
};
export const contentTagOptions = (items = [], extra = []) => {
  const options = new Map();
  [...extra, ...items.flatMap(getContentTags)].map(labelOf).forEach(label => {
    const key = normalizeFilterText(label);
    if (key && !/^policybhandar(?:$|[-_])/i.test(label)) options.set(key, options.get(key) || label.trim());
  });
  return [...options.values()].sort((a, b) => a.localeCompare(b));
};
export const hasContentFilters = filters => !!(filters.query?.trim() || filters.format !== 'all' || filters.language !== 'all' || filters.tag);
export const matchesContentFilters = (item, filters = EMPTY_CONTENT_FILTERS) => {
  if (filters.format !== 'all' && getContentFormat(item) !== filters.format) return false;
  if (filters.language !== 'all' && ![normalizeFilterText(filters.language), 'both'].includes(getContentLanguage(item))) return false;
  if (filters.tag && !getContentTags(item).some(tag => normalizeFilterText(tag) === normalizeFilterText(filters.tag))) return false;
  const query = normalizeFilterText(filters.query);
  return !query || normalizeFilterText([
    item.title, item.name, item.subtitle, item.description, item.quote, item.bannerGroupTitle,
    item.section, item.categoryName, item.subcategoryName, item.serviceCategoryName, item.serviceSubcategoryName,
    item.raw?.title, item.raw?.description, ...getContentTags(item),
  ].filter(Boolean).join(' ')).includes(query);
};
export const uniqueContentItems = items => {
  const seen = new Set();
  return (items || []).filter(item => {
    const key = item.id || item._id || `${item.fileUrl || item.mediaUrl || item.image || ''}:${item.title || ''}`;
    if (seen.has(key)) return false; seen.add(key); return true;
  });
};
export const collectSectionMaterials = sections => uniqueContentItems(Object.values(sections || {}).flatMap(items =>
  Array.isArray(items) ? items.flatMap(item => Array.isArray(item.data) ? item.data : [item]) : []));
export const inferMaterialScope = (items = [], provided = {}) => {
  if (provided.categoryId || provided.subcategoryId) return { categoryId: idOf(provided.categoryId), subcategoryId: idOf(provided.subcategoryId) };
  const single = field => { const values = [...new Set(items.map(item => idOf(item[field] || item.raw?.[field])).filter(Boolean))]; return values.length === 1 ? values[0] : ''; };
  return { categoryId: single('categoryId'), subcategoryId: single('subcategoryId') || single('rootSubcategoryId') };
};
export const materialFilterParams = (filters, scope = {}, baseQuery = '') => ({
  ...(scope.categoryId ? { categoryId: scope.categoryId } : {}),
  ...(scope.subcategoryId ? { subcategoryId: scope.subcategoryId } : {}),
  ...(CONTENT_FORMATS.find(value => value.id === filters.format)?.api ? { type: CONTENT_FORMATS.find(value => value.id === filters.format).api } : {}),
  ...(filters.language !== 'all' ? { language: filters.language === 'hindi' ? 'Hindi' : 'English' } : {}),
  ...(filters.tag ? { tag: filters.tag } : {}),
  ...((filters.query || baseQuery).trim() ? { search: (filters.query || baseQuery).trim() } : {}),
});
