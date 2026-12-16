export type Engine = 'taste' | 'community'
export interface Anime {
  id: number
  title: string
  cover: string
  year: number | null
  format: string
  episodes: number | null
  genres: string[]
  average: number | null
}
export interface Rating {
  id: number
  title: string
  genres: string[]
  score: number
  status: string
}
export interface Vote {
  id: number
  rating: number
}
export interface Library {
  ratings: Rating[]
  candidates: Anime[]
  votes: Record<number, Vote[]>
}
export interface PickResult extends Anime {
  match: number
  affinity: number
  shared: string[]
  links: { title: string; votes: number }[]
  complete: boolean
}
export type Rankings = Record<Engine, PickResult[]>
export interface Feed {
  name: string | null
  publicList: boolean
  count: number
  scored: number
  synced: number | null
  rankings: Rankings
  verified: boolean
  progress: string
  error: string
  configured: boolean
}
