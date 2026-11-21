import { Link, Outlet } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import LanguageSwitch from '../../components/LanguageSwitch'
import { ExaminiLogo } from '../../components/Logo'
import { t, useT } from '../../lib/i18n'
import AppLayout from '../../components/layout/AppLayout'
import { FullPageLoader } from '../../components/AuthRuntime'
import { isAuthenticated, useAuthStore } from '../../store/authStore'

export default function PublicSiteLayout() {
  useT()
  const auth = useAuthStore()
  if (!auth.authReady) return <FullPageLoader />
  if (isAuthenticated(auth)) return <AppLayout />
  return (
    <div className="guest-page public-site">
      <header className="guest-header">
        <div className="guest-header-inner">
          <ExaminiLogo />
          <nav className="guest-nav" aria-label={t('Điều hướng công khai')}>
            <Link to="/">{t('Trang chủ')}</Link>
            <a href="/#features">{t('Tính năng')}</a>
            <Link to="/public-bank">{t('Ngân hàng công khai')}</Link>
          </nav>
          <div className="guest-header-actions">
            <LanguageSwitch />
            <Link to="/login" className="btn btn-ghost btn-sm">{t('Đăng nhập')}</Link>
            <Link to="/register" className="btn btn-primary btn-sm">{t('Tạo tài khoản')}</Link>
          </div>
        </div>
      </header>
      <main className="public-site-main">
        <Outlet />
      </main>
      <footer className="guest-footer public-site-footer">
        <div className="guest-footer-main">
          <div className="guest-footer-brand">
            <strong>EXAMINI</strong>
            <p>{t('Nền tảng khảo thí trực tuyến ứng dụng AI.')}</p>
          </div>
          <div>
            <strong>{t('Khám phá')}</strong>
            <Link to="/public-bank">{t('Ngân hàng công khai')}</Link>
            <Link to="/public-bank?kind=QUESTION_SET">{t('Bộ câu hỏi công khai')}</Link>
          </div>
          <div>
            <strong>{t('Tài khoản')}</strong>
            <Link to="/login">{t('Đăng nhập')}</Link>
            <Link to="/register">{t('Tạo tài khoản')}</Link>
          </div>
          <div>
            <strong>{t('Bắt đầu')}</strong>
            <Link to="/login?redirect=/my-exams&guest=join">{t('Tham gia bằng mã thi')} <ArrowRight size={13} aria-hidden /></Link>
            <span>{t('Môi trường demo')}</span>
          </div>
        </div>
        <div className="guest-footer-bottom">
          <span>© 2026 EXAMINI</span>
          <span>{t('Ra đề và tổ chức thi có kiểm soát.')}</span>
        </div>
      </footer>
    </div>
  )
}
