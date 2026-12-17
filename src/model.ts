import type { MediaTitles, TitleLanguage } from './titles.ts'

export type Engine = 'taste' | 'community'
export interface Anime {
  id: number
  title: string
  titles?: MediaTitles
  cover: string
  year: number | null
  format: string
  episodes: number | null
  genres: string[]
  average: number | null
}
export interface MediaTag {
  id: number
  name: string
  rank: number
  spoiler: boolean
}
export interface Rating {
  id: number
  title: string
  genres: string[]
  tags?: MediaTag[]
  score: number
  status: string
}
export interface Vote {
  id: number
  rating: number
}
export interface Library {
  ratings: Rating[]
  candidates: (Anime & { tags?: MediaTag[] })[]
  votes: Record<number, Vote[]>
}
export interface PickResult extends Anime {
  match: number
  affinity: number
  shared: string[]
  sharedTags: string[]
  spoilerTags: string[]
  links: { title: string; votes: number }[]
  complete: boolean
}
export type Rankings = Record<Engine, PickResult[]>
export interface Preferences {
  blind: boolean
  complete: boolean
}
export type ExcludedAnime = Pick<Anime, 'id' | 'title'>
export interface Feed {
  name: string | null
  titleLanguage?: TitleLanguage
  publicList: boolean
  account?: { id: number; preferences: Preferences; excluded: ExcludedAnime[] }
  count: number
  scored: number
  synced: number | null
  rankings: Rankings
  verified: boolean
  progress: string
  error: string
  configured: boolean
}
