export const coverCdn = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/'
export const coverFilename = /^b[a-z]?\d{1,10}(?:-[A-Za-z0-9_-]{1,80})?\.(?:jpe?g|png|webp)$(?!\s)/i

export function coverPath(url: string | undefined) {
  const filename = url?.startsWith(coverCdn) ? url.slice(coverCdn.length) : ''
  return coverFilename.test(filename) ? '/api/cover/' + filename : undefined
}
