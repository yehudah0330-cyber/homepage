export type NextCare = { label: string; endDate: string } // 예: 한약 복용 종료일
export type OfferReason = 'full' | 'taken' // 꽉 참 / 먼저 예약한 분이 있음
export const OFFER_REASON: Record<OfferReason, string> = {
  full: '예약이 이미 꽉 찼습니다',
  taken: '먼저 예약하신 분이 계십니다'
}
export type OfferAlim = 'sent' | 'failed' | 'nophone' | 'notemplate'
export type Offer = { date: string; times: string[]; at: string; reason?: OfferReason; alim?: OfferAlim } // alim: 제안 알림톡 발송 결과 (at: 그때 시각)
export type Reservation = {
  id: string
  name: string
  phone: string // 숫자만
  date: string // YYYY-MM-DD
  time: string // HH:mm
  status: 'pending' | 'confirmed' | 'cancelled' // pending: 신청 접수, 확인 전
  service?: string
  replaces?: string // 변경 신청이면 바꾸려는 예약의 번호
  offer?: Offer // 병원이 제안하고 환자의 답을 기다리는 시간
  visit?: 'came' | 'absent' // 지난 예약에 병원이 표시: 오심 / 안 오심 (표시 없으면 빈칸)
  createdAt: string
  nextCare?: NextCare
}
export type Notice = { id: string; text: string; createdAt: string }
export type Column = { id: string; title: string; body: string; date: string; createdAt: string } // body: 빈 줄로 문단 구분
export type MessageKind = 'confirm' | 'change' | 'cancel' | 'reminder' | 'care'
export type OutboxItem = {
  id: string
  key: string // 중복 발송 방지용 (예: reminder:예약ID)
  kind: MessageKind
  to: string
  channel: 'alimtalk' | 'sms'
  text: string
  at: string
  status: 'preview' | 'sent'
}
export type CreateInput = { name: string; phone: string; date: string; time: string }
