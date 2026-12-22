export function getGalleryImageContentUrl(imageId: string) {
  return `/api/gallery/images/${encodeURIComponent(imageId)}/content`;
}

export function getGalleryImagePreviewUrl(imageId: string) {
  return `${getGalleryImageContentUrl(imageId)}?preview=640`;
}
