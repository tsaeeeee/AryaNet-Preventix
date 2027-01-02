export async function resizePhoto(file) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 12000000
  )
    throw Error('Choose a JPEG, WebP or PNG up to 12 MB.')
  const img = await createImageBitmap(file)
  const scale = Math.min(1, 1024 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  const photo = canvas.toDataURL('image/jpeg', 0.74)
  if (photo.length > 750000) throw Error('Try a smaller photo.')
  return photo
}
