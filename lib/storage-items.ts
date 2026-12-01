export interface StorageItemLike {
  id: string;
  title: string;
  type: string;
  file_url?: string;
  fileUrl?: string;
  thumbnail_url?: string;
  created_at?: string;
  createdAt?: string;
}

type StorageItemClassification = {
  type?: string;
  file_url?: string;
  fileUrl?: string;
};

function getStorageItemUrl(item: StorageItemClassification) {
  return (item.file_url || item.fileUrl || '').toLowerCase().split(/[?#]/, 1)[0];
}

export function isImageStorageItem(item: StorageItemClassification) {
  const fileUrl = getStorageItemUrl(item);
  return item.type?.toLowerCase() === 'image' ||
    fileUrl.includes('/pic/') ||
    /\.(avif|gif|jpe?g|png|webp)$/.test(fileUrl);
}

export function isVideoStorageItem(item: StorageItemClassification) {
  const fileUrl = getStorageItemUrl(item);
  return item.type?.toLowerCase() === 'video' ||
    fileUrl.includes('/videos/') ||
    /\.(mp4|webm|mov|avi|mkv)$/.test(fileUrl);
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
