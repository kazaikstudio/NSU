export type HomepageMediaCategory = 'official-videos' | 'hot-comedies';
export type PictureCategory = 'pictures' | 'artwork';

export interface StorageItemLike {
  id: string;
  title: string;
  type: string;
  file_url?: string;
  fileUrl?: string;
  url?: string;
  thumbnail_url?: string;
  homepage_category?: HomepageMediaCategory | null;
  picture_category?: PictureCategory | null;
  source?: string;
  created_at?: string;
  createdAt?: string;
}

type StorageItemClassification = {
  type?: string;
  file_url?: string;
  fileUrl?: string;
  url?: string;
  title?: string;
  file_name?: string;
  fileName?: string;
  thumbnail_url?: string | null;
  homepage_category?: HomepageMediaCategory | null;
  picture_category?: PictureCategory | null;
};

function normalizeStorageSearchText(value: string) {
  return value
    .toLowerCase()
    .replace(/%20/gi, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesStorageItemSearch(
  item: StorageItemClassification,
  query: string,
) {
  const normalizedQuery = normalizeStorageSearchText(query);
  if (!normalizedQuery) return true;

  return [item.title, item.file_name, item.fileName, item.file_url, item.fileUrl, item.url]
    .some((value) => value && normalizeStorageSearchText(value).includes(normalizedQuery));
}

function getStorageItemUrl(item: StorageItemClassification) {
  return (item.file_url || item.fileUrl || '').toLowerCase().split(/[?#]/, 1)[0];
}

function getStorageItemMediaType(item: StorageItemClassification) {
  const fileUrl = getStorageItemUrl(item);
  if (fileUrl.includes('/pic/')) return 'image';
  if (fileUrl.includes('/videos/')) return 'video';
  if (/\.(avif|gif|jpe?g|png|webp)$/.test(fileUrl)) return 'image';
  if (/\.(mp4|webm|mov|avi|mkv)$/.test(fileUrl)) return 'video';
  return null;
}

export function isImageStorageItem(item: StorageItemClassification) {
  const mediaType = getStorageItemMediaType(item);
  return mediaType === 'image' || (mediaType === null && item.type?.toLowerCase() === 'image');
}

export function getStoragePictureCategory(item: StorageItemClassification): PictureCategory | null {
  if (!isImageStorageItem(item)) return null;
  return item.picture_category === 'artwork' ? 'artwork' : 'pictures';
}

export function isVideoStorageItem(item: StorageItemClassification) {
  const mediaType = getStorageItemMediaType(item);
  return mediaType === 'video' || (mediaType === null && item.type?.toLowerCase() === 'video');
}

export function getStorageHomepageCategory(item: StorageItemClassification): HomepageMediaCategory {
  if (item.homepage_category === 'official-videos' || item.homepage_category === 'hot-comedies') {
    return item.homepage_category;
  }
  return isVideoStorageItem(item) ? 'official-videos' : 'hot-comedies';
}

export const inMemoryStorageItems: StorageItemLike[] = [];

export function getInMemoryStorageItems() {
  return inMemoryStorageItems.slice();
}

export function pushInMemoryStorageItem(item: StorageItemLike) {
  inMemoryStorageItems.unshift({ ...item });
  return item;
}

export function updateStorageItemTitle<T extends StorageItemLike>(items: T[], id: string, nextTitle: string) {
  const sanitizedTitle = nextTitle.trim();

  return items.map((item) => (
    item.id === id ? { ...item, title: sanitizedTitle || item.title } : item
  ));
}

export function deleteInMemoryStorageItem(id: string) {
  const itemIndex = inMemoryStorageItems.findIndex((item) => item.id === id);

  if (itemIndex === -1) {
    return null;
  }

  const [removedItem] = inMemoryStorageItems.splice(itemIndex, 1);
  return removedItem;
}

export function updateInMemoryStorageItemTitle(id: string, nextTitle: string) {
  const sanitizedTitle = nextTitle.trim();
  const itemIndex = inMemoryStorageItems.findIndex((item) => item.id === id);

  if (itemIndex === -1) {
    return null;
  }

  inMemoryStorageItems[itemIndex] = {
    ...inMemoryStorageItems[itemIndex],
    title: sanitizedTitle || inMemoryStorageItems[itemIndex].title,
  };

  return inMemoryStorageItems[itemIndex];
}
