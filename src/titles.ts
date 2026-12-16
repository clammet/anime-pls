const titleKeys = {
  ROMAJI: 'romaji',
  ENGLISH: 'english',
  NATIVE: 'native',
  ROMAJI_STYLISED: 'romajiStylised',
  ENGLISH_STYLISED: 'englishStylised',
  NATIVE_STYLISED: 'nativeStylised',
} as const

export type TitleLanguage = keyof typeof titleKeys
export type MediaTitles = Record<(typeof titleKeys)[TitleLanguage], string | null>

export function preferredTitle(titles?: MediaTitles | null, language: TitleLanguage = 'ROMAJI') {
  return titles?.[titleKeys[language]] || titles?.romaji || titles?.english || titles?.native
}
