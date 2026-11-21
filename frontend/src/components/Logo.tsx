import { Link } from 'react-router-dom'

export function ExaminiMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect width="48" height="48" fill="#0c27cf" />
      <path d="M12 11H36V17H19V21H34V27H19V31H36V37H12V11Z" fill="#fff" />
      <path d="M32 7L40 15H34L29 10L32 7Z" fill="#e8eafb" />
      <path d="M8 40L14 34H20L12 42H8V40Z" fill="#e8eafb" />
    </svg>
  )
}

export function ExaminiLogo({ compact = false, to = '/' }: { compact?: boolean; to?: string }) {
  return (
    <Link to={to} className="examini-logo" aria-label="EXAMINI">
      <ExaminiMark size={compact ? 30 : 36} />
      <span>EXAMINI</span>
    </Link>
  )
}
