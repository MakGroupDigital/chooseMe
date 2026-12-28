import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
const isIOSBrowser = () => {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  const touchApple = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const native = Boolean((window as any).__TAURI_INTERNALS__ || (window as any).Capacitor?.isNativePlatform?.());
  const standalone = Boolean((navigator as any).standalone || window.matchMedia('(display-mode: standalone)').matches);
  return touchApple && !native && !standalone;
};
function measure(node: HTMLDivElement | null) {
  if (typeof window === 'undefined') return { height: 0, top: 0, width: 0, reserve: 0, mobileHost: false };
  const viewport = window.visualViewport;
  const visualHeight = viewport && Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : window.innerHeight;
  const visualTop = viewport && Number.isFinite(viewport.offsetTop) ? Math.max(0, viewport.offsetTop) : 0;
  const viewportWidth = viewport?.width || window.innerWidth;
  const host = node?.closest<HTMLElement>('.cm-creation-host');
  let width = viewportWidth, top = visualTop, height = visualHeight;
  if (host && host.clientHeight > 0 && host.clientWidth > 0) {
    const rect = host.getBoundingClientRect();
    const scale = rect.height > 0 ? rect.height / host.clientHeight : 1;
    const visibleStart = Math.max(rect.top, visualTop), visibleEnd = Math.min(rect.bottom, visualTop + visualHeight);
    width = host.clientWidth;
    if (visibleEnd > visibleStart && Number.isFinite(scale) && scale > 0) {
      top = Math.max(0, (visibleStart - rect.top) / scale);
      height = Math.min(host.clientHeight - top, (visibleEnd - visibleStart) / scale);
    } else { top = 0; height = Math.min(host.clientHeight, visualHeight); }
  }
  const mobileHost = width <= 600;
  // Safari mobile toolbar may report an unchanged layout/visual height during transition.
  // Reserve extra bottom space only in the ambiguous iPhone browser case, never desktop or native.
  const reserve = isIOSBrowser() && mobileHost && Math.abs(visualHeight - window.innerHeight) < 3 && visualTop < 2 && height >= 400 ? 90 : 0;
  return { height: Math.max(0, Math.floor(height - reserve)), top: Math.floor(top), width: Math.floor(width), reserve, mobileHost };
}
export function useVisualViewportStyle() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(() => measure(null));
  useLayoutEffect(() => {
    let frame = 0;
    const refresh = () => { if (frame) cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = 0; const next = measure(ref.current); setSize(prev => prev.height === next.height && prev.top === next.top && prev.width === next.width && prev.reserve === next.reserve ? prev : next); }); };
    const host = ref.current?.closest<HTMLElement>('.cm-creation-host');
    const observer = typeof ResizeObserver !== 'undefined' && host ? new ResizeObserver(refresh) : null;
    if (observer && host) observer.observe(host);
    refresh(); window.addEventListener('resize', refresh); window.addEventListener('orientationchange', refresh);window.visualViewport?.addEventListener('resize', refresh);window.visualViewport?.addEventListener('scroll', refresh);
    return () => { if (frame) cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener('resize', refresh);window.removeEventListener('orientationchange', refresh);window.visualViewport?.removeEventListener('resize', refresh);window.visualViewport?.removeEventListener('scroll', refresh); };
  }, []);
  return { ref, style: { '--cm-vvh': size.height > 0 ? `${size.height}px` : '100svh', '--cm-vvt': `${size.top}px`, '--cm-browser-reserve': `${size.reserve}px` } as CSSProperties, compact: size.height > 0 && size.height <= 740, short: size.height > 0 && size.height <= 535, mobile: size.mobileHost };
}
