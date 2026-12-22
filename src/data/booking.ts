// 예약과 관리자 로그인: 항상 우리 서버(worker)와 통신합니다.
import type { Offer, OfferReason, Reservation } from './types'

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await res.json().catch(() => null)
  if (!res.ok || data === null) throw Object.assign(new Error((data as { error?: string } | null)?.error || '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'), { status: res.status })
  return data as T
}

export type Input = { name: string; phone: string; date: string; time: string; service: string }

// 안내 링크로 보는 예약 한 건 (이름은 가려서 옵니다)
export type OneReservation = {
  id: string; name: string; date: string; time: string; status: Reservation['status']; service?: string
  past: boolean; canChange: boolean; next?: { date: string; time: string }
  offer?: Offer & { id: string } // id: 제안이 걸린 예약 번호
}

export const booking = {
  one: (id: string) => call<OneReservation>(`/api/reservations/${encodeURIComponent(id)}`),
  change: (id: string, date: string, time: string) => call<{ ok: true; kept: boolean }>(`/api/reservations/${encodeURIComponent(id)}/change`, 'POST', { date, time }),
  accept: (id: string, time: string) => call<{ ok: true }>(`/api/reservations/${encodeURIComponent(id)}/accept`, 'POST', { time }),
  offer: (id: string, date: string, times: string[], reason?: OfferReason) => call<Reservation & { alimtalk?: 'sent' | 'failed' | 'nophone' | 'notemplate' | 'duplicate' }>(`/api/admin/reservations/${id}/offer`, 'POST', { date, times, reason }),
  status: () => call<{ open: boolean; preview: boolean }>('/api/booking-status'),
  availability: (date: string) => call<Record<string, number>>(`/api/availability?date=${date}`),
  request: (input: Input) => call<Reservation>('/api/reservations', 'POST', input),
  mine: (name: string, phone: string) => call<Reservation[]>(`/api/reservations/lookup?${new URLSearchParams({ name, phone })}`),
  cancel: (id: string) => call<Reservation>(`/api/reservations/${id}/cancel`, 'POST'),
  closedDays: () => call<Record<string, string>>('/api/closed-days'),
  session: () => call<{ admin: boolean; role: 'owner' | 'staff1' | 'staff2' | null; ready: boolean }>('/api/session'),
  login: (password: string, remember: boolean) => call('/api/login', 'POST', { password, remember }),
  logout: () => call('/api/logout', 'POST'),
  logoutAll: () => call('/api/admin/logout-all', 'POST'),
  list: () => call<Reservation[]>('/api/admin/reservations'),
  add: (input: Input) => call('/api/admin/reservations', 'POST', input),
  removeCancelled: (id: string) => call(`/api/admin/reservations/${id}`, 'DELETE'),
  update: (id: string, change: Partial<Pick<Reservation, 'status' | 'date' | 'time'>> & { visit?: 'came' | 'absent' | '' }) => call<Reservation & { alimtalk?: 'sent' | 'failed' | 'nophone' }>(`/api/admin/reservations/${id}`, 'PATCH', change)
}
