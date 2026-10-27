import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent, ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Flower2, X } from 'lucide-react';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import en from '../i18n/en.json';
import { t } from '../i18n';
import type { Key, Lang } from '../i18n';
import { useDialog } from '../ui/useDialog';
import { KMark, Wordmark } from './Wordmark';
import { PAGE_IDS, SHOT_AR, VARS, shotName, shotUrl } from './pages';
import rings from './rings.json';

const SEEN_KEY = 'kimya.intro.v1';
const LANG_KEY = 'kimya.intro.lang';
const SWIPE_PX = 48;

/** True on the very first visit (nothing stored yet). Storage that throws counts as "seen": never nag. */
export const introUnseen = (): boolean => {
  try { return localStorage.getItem(SEEN_KEY) === null; } catch { return false; }
};
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* storage unavailable */ } };
const loadLang = (): Lang => {
  try { const v = localStorage.getItem(LANG_KEY); if (v === 'en' || v === 'ar') return v; } catch { /* ignore */ }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
};
const saveLang = (l: Lang) => { try { localStorage.setItem(LANG_KEY, l); } catch { /* ignore */ } };

/** Fill {placeholders} from VARS; each goes in <bdi dir="ltr"> so tool names, formulas and shortcuts never mirror in RTL. */
function rich(text: string): ReactNode {
  return text.split(/(\{\w+\})/).map((p, i) => {
    const m = /^\{(\w+)\}$/.exec(p);
    return m ? <bdi key={i} dir="ltr" className="intro-tk">{VARS[m[1]] ?? m[1]}</bdi> : <Fragment key={i}>{p}</Fragment>;
  });
}
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));

type Props = { phone: boolean; dark: boolean; onClose: () => void };

/** Introduction + tutorial window: page 1 is the welcome (animated wordmark), pages 2-14 are screenshots of the real app. */
export function Intro({ phone, dark, onClose }: Props) {
  const [page, setPage] = useState(0);
  const [lang, setLang] = useState<Lang>(loadLang);
  const ref = useRef<HTMLDivElement>(null);
  const total = PAGE_IDS.length;
  const rtl = lang === 'ar';
  const close = useCallback(() => { markSeen(); onClose(); }, [onClose]);
  useDialog(ref, close);

  const go = useCallback((d: number) => setPage((p) => Math.max(0, Math.min(total - 1, p + d))), [total]);
  const next = useCallback(() => { if (page >= total - 1) close(); else go(1); }, [page, total, close, go]);
  const live = useRef({ next, go, rtl });
  live.current = { next, go, rtl };

  // Arrow keys move the way they point; in Arabic the pages run right to left.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      const { next: n, go: g, rtl: r } = live.current;
      if ((e.key === 'ArrowRight') !== r) n(); else g(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Swipe (touch only), same direction rule as the arrow keys.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onDown = (e: RPointerEvent) => { down.current = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY } : null; };
  const onUp = (e: RPointerEvent) => {
    const d0 = down.current; down.current = null;
    if (!d0) return;
    const dx = e.clientX - d0.x, dy = e.clientY - d0.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if ((dx < 0) !== live.current.rtl) live.current.next(); else live.current.go(-1);
  };

  const id = PAGE_IDS[page];
  const sub = (phone && `${id}.subPhone` in en ? `${id}.subPhone` : `${id}.sub`) as Key;
  const url = page > 0 ? shotUrl(page, phone, dark) : '';
  const ring = page > 0 ? (rings[phone ? 'phone' : 'desktop'] as Record<string, number[] | undefined>)[shotName(page)] : undefined;

  // Warm the next screenshot so it is there when the page turns.
  useEffect(() => {
    if (page + 1 < total) new Image().src = shotUrl(page + 1, phone, dark);
  }, [page, phone, dark, total]);

  const last = page === total - 1;
  const Fwd = rtl ? ChevronLeft : ChevronRight;
  const Back = rtl ? ChevronRight : ChevronLeft;
  const setL = (l: Lang) => { setLang(l); saveLang(l); };

  return (
    <div className={'overlay intro-overlay' + (phone ? ' phone phone-dialog' : '')} onPointerDown={(e) => { if (e.target === e.currentTarget && !phone) close(); }}>
      <div className={'dialog intro' + (phone ? ' intro-phone' : '')} role="dialog" aria-modal="true" aria-label={t('window', lang)} ref={ref} tabIndex={-1} dir={rtl ? 'rtl' : 'ltr'} lang={lang}>
        <header className="intro-head">
          <KMark size={phone ? 24 : 20} />
          <span className="intro-gap" />
          <div className="intro-lang" dir="ltr" role="group" aria-label={t('langs', lang)}>
            <button type="button" lang="en" aria-pressed={lang === 'en'} onClick={() => setL('en')}>English</button>
            <button type="button" lang="ar" aria-pressed={lang === 'ar'} onClick={() => setL('ar')}>العربية</button>
          </div>
          <button type="button" className="btn-icon" aria-label={t('closeWindow', lang)} onClick={close}><X size={18} aria-hidden /></button>
        </header>
        <div className="intro-stage" onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { down.current = null; }}>
          <div className="intro-pic">
            {page === 0 ? (
              <div className="intro-hero"><Wordmark draw /></div>
            ) : (
              <div className="intro-frame" style={{ ['--ar' as string]: phone ? SHOT_AR.phone : SHOT_AR.desktop }}>
                <img key={url} src={url} alt="" loading="lazy" decoding="async" draggable={false} />
                {ring && <span className="intro-ring" aria-hidden style={{ left: `${ring[0]}%`, top: `${ring[1]}%`, width: `${ring[2]}%`, height: `${ring[3]}%` }} />}
              </div>
            )}
          </div>
          <div className="intro-text" aria-live="polite">
            <h2 className="intro-title">{rich(t(`${id}.title` as Key, lang))}</h2>
            <p className="intro-sub">{rich(t(sub, lang))}</p>
            {page === 0 && <p className="intro-new"><span className="intro-badge"><Flower2 size={12} aria-hidden />{rich(t('intro.newBadge', lang))}</span> {t('intro.new', lang)}</p>}
            {page === 0 && <p className="intro-credit">{t('intro.credit', lang)}</p>}
          </div>
        </div>
        <footer className="intro-foot">
          {page === 0
            ? <button type="button" className="btn intro-btn intro-prev" onClick={close}>{t('close', lang)}</button>
            : <button type="button" className="btn intro-btn intro-prev" onClick={() => go(-1)}><Back size={16} aria-hidden />{t('prev', lang)}</button>}
          <span className="intro-count" dir="ltr" role="status" aria-label={fill(t('page', lang), { n: page + 1, total })}>{page + 1} / {total}</span>
          <button type="button" className="btn btn-primary intro-btn intro-next" onClick={next}>{last ? t('start', lang) : <>{t('next', lang)}<Fwd size={16} aria-hidden /></>}</button>
        </footer>
      </div>
    </div>
  );
}
