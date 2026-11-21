import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, BarChart3, BookOpenCheck, ClipboardCheck, KeyRound, Search, ShieldCheck, Sparkles, Users } from 'lucide-react'
import LanguageSwitch from '../../components/LanguageSwitch'
import { ExaminiLogo } from '../../components/Logo'
import { t, useT } from '../../lib/i18n'

function CountMetric({ value }: { value: number }) {
  const ref = useRef<HTMLElement>(null)
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    const element = ref.current
    if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(value)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries[0]?.isIntersecting) return
      observer.disconnect()
      const started = performance.now()
      const duration = 700
      const frame = (now: number) => {
        const progress = Math.min(1, (now - started) / duration)
        const eased = 1 - Math.pow(1 - progress, 3)
        setDisplay(Math.round(value * eased))
        if (progress < 1) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { threshold: 0.6 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [value])

  return <strong ref={ref}>{display}</strong>
}

export default function GuestLandingPage() {
  useT()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [showcase, setShowcase] = useState(0)
  const proofRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => setShowcase(current => (current + 1) % 3), 4500)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) return
    const root = proofRef.current
    if (!root) return
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.setAttribute('data-visible', 'true')
          observer.unobserve(entry.target)
        }
      })
    }, { threshold: 0.18 })
    root.querySelectorAll('[data-reveal]').forEach(element => observer.observe(element))
    return () => observer.disconnect()
  }, [])

  function searchPublic(e: FormEvent) {
    e.preventDefault()
    const term = query.trim()
    navigate(term ? `/public-bank?q=${encodeURIComponent(term)}` : '/public-bank')
  }

  return (
    <div className="guest-page">
      <header className="guest-header">
        <div className="guest-header-inner">
          <ExaminiLogo />
          <nav className="guest-nav" aria-label={t('Điều hướng công khai')}>
            <a href="#features">{t('Tính năng')}</a>
            <a href="#how-it-works">{t('Cách hoạt động')}</a>
            <Link to="/public-bank">{t('Ngân hàng công khai')}</Link>
          </nav>
          <div className="guest-header-actions">
            <LanguageSwitch />
            <Link to="/login" className="btn btn-ghost btn-sm">{t('Đăng nhập')}</Link>
            <Link to="/register" className="btn btn-primary btn-sm">{t('Tạo tài khoản')}</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="guest-hero">
          <div className="guest-hero-copy">
            <p className="guest-kicker"><Sparkles size={16} aria-hidden /> {t('Nền tảng khảo thí ứng dụng AI')}</p>
            <h1>{t('Ra đề, tổ chức thi và chấm bài trong một nơi.')}</h1>
            <p className="guest-lead">{t('Tạo câu hỏi từ tài liệu, tổ chức kỳ thi có giám sát và phân tích kết quả với quy trình rõ ràng.')} </p>
            <form className="guest-search" onSubmit={searchPublic}>
              <Search size={20} aria-hidden />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={t('Tìm câu hỏi hoặc chủ đề công khai')}
                aria-label={t('Tìm câu hỏi công khai')}
              />
              <button type="submit" className="btn btn-primary">{t('Tìm kiếm')} <ArrowRight size={16} aria-hidden /></button>
            </form>
            <div className="guest-topic-list" aria-label={t('Chủ đề nổi bật')}>
              {[t('Toán học'), t('Lập trình'), t('Tiếng Anh'), t('Vật lý')].map(topic =>
                <Link key={topic} to={`/public-bank?q=${encodeURIComponent(topic)}`}>{topic}</Link>
              )}
            </div>
          </div>

          <div className="guest-hero-demo" aria-label={t('Tổng quan quy trình EXAMINI')}>
            <div className="guest-demo-head">
              <span>{t('Bảng điều khiển')}</span>
              <span className="guest-live-dot">{t('Đang hoạt động')}</span>
            </div>
            <div className="guest-demo-body">
              <div className="guest-demo-stat">
                <span>{t('Câu hỏi sẵn dùng')}</span>
                <strong>54</strong>
              </div>
              <div className="guest-demo-stat">
                <span>{t('Đề thi công khai')}</span>
                <strong>9</strong>
              </div>
            </div>
            <div className="guest-demo-flow">
              <div><span>01</span><strong>{t('Tài liệu')}</strong></div>
              <ArrowRight size={18} aria-hidden />
              <div><span>02</span><strong>{t('Sinh câu hỏi')}</strong></div>
              <ArrowRight size={18} aria-hidden />
              <div><span>03</span><strong>{t('Thi và chấm')}</strong></div>
            </div>
            <div className="guest-demo-bars" aria-hidden="true">
              {[72, 48, 86, 64, 92, 76, 54].map((height, index) => <span key={index} style={{ height: `${height}%` }} />)}
            </div>
          </div>
        </section>

        <section ref={proofRef} className="guest-proof" aria-label={t('Điểm mạnh của EXAMINI')}>
          <div data-reveal><CountMetric value={9} /><span>{t('dạng câu hỏi')}</span></div>
          <div data-reveal><strong className="guest-proof-text">AI</strong><span>{t('hỗ trợ soạn đề')}</span></div>
          <div data-reveal><strong className="guest-proof-text">24/7</strong><span>{t('làm bài và xem kết quả')}</span></div>
          <div data-reveal><CountMetric value={3} /><span>{t('vai trò người dùng')}</span></div>
        </section>

        <section className="guest-showcase" aria-label={t('Quy trình trực quan')}>
          <div className="guest-showcase-copy">
            <p className="guest-kicker">01 / {t('Sinh đề')} 02 / {t('Thi trực tuyến')} 03 / {t('Phân tích')}</p>
            <h2>{t('Mọi bước đều trực quan và dễ theo dõi.')}</h2>
            <p>{t('Theo dõi tài liệu, câu hỏi, lượt thi và kết quả ngay trong bảng điều khiển thống nhất.')}</p>
            <div className="guest-showcase-dots" aria-label={t('Chọn phần xem')}>
              {[0, 1, 2].map(index => (
                <button key={index} type="button" aria-label={t('Bản xem {0}', { 0: index + 1 })} aria-current={showcase === index ? 'true' : undefined} onClick={() => setShowcase(index)}>
                  <span />
                </button>
              ))}
            </div>
          </div>
          <div className="guest-showcase-window">
            <div className="guest-showcase-toolbar">
              <div><span /><span /><span /></div>
              <strong>EXAMINI</strong>
              <span>{t('Tự động')} · 0{showcase + 1}</span>
            </div>
            <div className="guest-showcase-slides" style={{ transform: `translateX(-${showcase * 100}%)` }}>
              <div className="guest-showcase-slide">
                <aside>
                  <strong>AI</strong>
                  <span>{t('Nguồn tài liệu')}</span>
                  <span>{t('Câu hỏi sinh ra')}</span>
                  <span>{t('Giáo viên duyệt')}</span>
                </aside>
                <div className="guest-question-preview">
                  <div className="guest-preview-head"><span>{t('Câu hỏi 03')}</span><span className="badge badge-info">{t('Trung bình')}</span></div>
                  <h3>{t('Lập trình hướng đối tượng giúp giải quyết vấn đề bằng cách nào?')}</h3>
                  <div className="guest-preview-options">
                    <span>A. {t('Mô hình hóa đối tượng')}</span>
                    <span>B. {t('Chạy tuần tự')}</span>
                    <span>C. {t('Xóa bộ nhớ')}</span>
                    <span>D. {t('Viết duy nhất hàm main')}</span>
                  </div>
                  <div className="guest-preview-status"><span>{t('Đáp án đã chọn')}</span><strong>{t('Đang chờ duyệt')}</strong></div>
                </div>
              </div>
              <div className="guest-showcase-slide">
                <div className="guest-exam-preview">
                  <div className="guest-exam-top"><strong>OOP · {t('Giữa kỳ')}</strong><span>14:28</span></div>
                  <div className="guest-exam-progress"><span /></div>
                  <div className="guest-exam-grid">
                    {[1,2,3,4,5,6,7,8,9,10,11,12].map(number => <span key={number} data-active={number === 4 ? 'true' : undefined} data-done={number < 4 ? 'true' : undefined}>{number}</span>)}
                  </div>
                  <div className="guest-exam-alert"><ShieldCheck size={17} aria-hidden /><span>{t('Đang giám sát bằng trình duyệt')}</span></div>
                </div>
                <div className="guest-camera-preview">
                  <div className="guest-camera-face"><span /></div>
                  <strong>{t('Camera ổn định')}</strong>
                  <small>{t('Không phát hiện dấu hiệu bất thường')}</small>
                </div>
              </div>
              <div className="guest-showcase-slide">
                <aside className="guest-score-side">
                  <strong>78%</strong>
                  <span>{t('Điểm trung bình')}</span>
                  <small>{t('Tăng 12% sau 3 lần thi')}</small>
                </aside>
                <div className="guest-chart-preview">
                  <div className="guest-chart-head"><strong>{t('Phân bố điểm')}</strong><span>{t('24 bài nộp')}</span></div>
                  <div className="guest-chart-bars">
                    {[42,58,76,64,88,72,91,68].map((height,index) => <span key={index} style={{ height: `${height}%` }} />)}
                  </div>
                  <div className="guest-chart-axis"><span>0</span><span>50</span><span>100</span></div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="guest-section" id="features">
          <div className="guest-section-head">
            <p className="guest-kicker">{t('Một nền tảng, trọn quy trình')}</p>
            <h2>{t('Từ ngân hàng câu hỏi đến báo cáo kết quả')}</h2>
          </div>
          <div className="guest-feature-grid">
            <article>
              <Sparkles size={24} aria-hidden />
              <h3>{t('Sinh đề bằng AI')}</h3>
              <p>{t('Dùng chủ đề, Word, PDF, ảnh hoặc liên kết để tạo câu hỏi nháp. Mọi kết quả đều chờ giáo viên duyệt.')}</p>
              <Link to="/login">{t('Xem quy trình')} <ArrowRight size={15} aria-hidden /></Link>
            </article>
            <article>
              <ClipboardCheck size={24} aria-hidden />
              <h3>{t('Tổ chức và chấm bài')}</h3>
              <p>{t('Lên lịch, xáo trộn câu hỏi và đáp án, chấm trắc nghiệm tự động và hỗ trợ chấm tự luận.')}</p>
              <Link to="/login">{t('Đăng nhập để tiếp tục')} <ArrowRight size={15} aria-hidden /></Link>
            </article>
            <article>
              <ShieldCheck size={24} aria-hidden />
              <h3>{t('Giám sát minh bạch')}</h3>
              <p>{t('Ghi nhận chuyển tab, toàn màn hình và camera để người giám sát đối chiếu thay vì kết luận gian lận tự động.')}</p>
              <Link to="/login">{t('Tìm hiểu thêm')} <ArrowRight size={15} aria-hidden /></Link>
            </article>
            <article>
              <BarChart3 size={24} aria-hidden />
              <h3>{t('Phân tích kết quả')}</h3>
              <p>{t('Theo dõi độ khó, độ phân biệt, kết quả theo chủ đề và năng lực từng học sinh hoặc cả lớp.')}</p>
              <Link to="/login">{t('Xem thống kê')} <ArrowRight size={15} aria-hidden /></Link>
            </article>
          </div>
        </section>

        <section className="guest-section guest-how" id="how-it-works">
          <div className="guest-section-head">
            <p className="guest-kicker">{t('Bắt đầu trong vài bước')}</p>
            <h2>{t('Cách EXAMINI hoạt động')}</h2>
          </div>
          <ol className="guest-steps">
            <li><span>01</span><div><h3>{t('Chọn hoặc tải kiến thức')}</h3><p>{t('Giáo viên dùng tài liệu nội bộ hoặc ngân hàng câu hỏi có sẵn.')}</p></div></li>
            <li><span>02</span><div><h3>{t('Tạo và phê duyệt đề')}</h3><p>{t('AI đề xuất nháp; người ra đề xem lại trước khi đưa vào đề thi.')}</p></div></li>
            <li><span>03</span><div><h3>{t('Làm bài và nhận phân tích')}</h3><p>{t('Học sinh làm bài, nộp bài và xem kết quả khi giáo viên công bố.')}</p></div></li>
          </ol>
        </section>

        <section className="guest-audience">
          <div>
            <Users size={24} aria-hidden />
            <p className="guest-kicker">{t('Cho mọi vai trò')}</p>
            <h2>{t('Giáo viên, học sinh và quản trị trong cùng một quy trình.')}</h2>
          </div>
          <div className="guest-audience-actions">
            <Link to="/public-bank" className="btn btn-primary btn-lg"><BookOpenCheck size={18} aria-hidden /> {t('Xem ngân hàng công khai')}</Link>
            <Link to="/login?redirect=/my-exams&guest=join" className="btn btn-secondary btn-lg"><KeyRound size={18} aria-hidden /> {t('Tham gia bằng mã thi')}</Link>
          </div>
        </section>
      </main>

      <footer className="guest-footer">
        <div className="guest-footer-main">
          <div className="guest-footer-brand">
            <strong>EXAMINI</strong>
            <p>{t('Nền tảng khảo thí trực tuyến ứng dụng AI.')}</p>
          </div>
          <div>
            <strong>{t('Sản phẩm')}</strong>
            <Link to="/public-bank">{t('Ngân hàng công khai')}</Link>
            <a href="#features">{t('Tính năng')}</a>
            <a href="#how-it-works">{t('Cách hoạt động')}</a>
          </div>
          <div>
            <strong>{t('Tài khoản')}</strong>
            <Link to="/login">{t('Đăng nhập')}</Link>
            <Link to="/register">{t('Tạo tài khoản')}</Link>
            <Link to="/forgot-password">{t('Quên mật khẩu')}</Link>
          </div>
          <div>
            <strong>{t('Hỗ trợ')}</strong>
            <a href="mailto:admin@examini.local">{t('Liên hệ quản trị')}</a>
            <span>{t('Môi trường demo')}</span>
          </div>
        </div>
        <div className="guest-footer-bottom">
          <span>© 2026 EXAMINI</span>
          <span>{t('Xây dựng để ra đề và tổ chức thi có kiểm soát.')}</span>
        </div>
      </footer>
    </div>
  )
}
