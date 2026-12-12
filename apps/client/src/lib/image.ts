import { SERVER_URL, IMAGE_PROXY } from "../config";

/** Aceita https; caminho relativo é resolvido contra o servidor (https, ou http em localhost no dev). */
export function safeImageUrl(raw: string | undefined | null, base: string = SERVER_URL): string | null {
  if (!raw) return null;
  try {
    const isRelative = raw.startsWith("/") && !raw.startsWith("//");
    const url = new URL(raw, base);
    if (url.protocol === "https:") return url.toString();
    if (isRelative && url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) {
      return url.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function proxied(url: string, w: number, h: number, template: string = IMAGE_PROXY): string | null {
  if (!template) return null;
  // proxy público não alcança localhost
  if (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(url)) return null;
  return template
    .replace("{url}", encodeURIComponent(url))
    .replace("{w}", String(Math.round(w)))
    .replace("{h}", String(Math.round(h)));
}

export interface ImageSources {
  proxy: { src: string; srcSet: string } | null;
  original: string;
}

export function imageSources(raw: string | undefined, w: number, h: number, template: string = IMAGE_PROXY): ImageSources | null {
  const url = safeImageUrl(raw);
  if (!url) return null;
  const p1 = proxied(url, w, h, template);
  const p2 = proxied(url, w * 2, h * 2, template);
  return { proxy: p1 && p2 ? { src: p1, srcSet: `${p1} 1x, ${p2} 2x` } : null, original: url };
}

/** Gradiente determinístico a partir de um id (fallback visual). */
export function gradientFor(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue1 = Math.abs(h) % 360;
  const hue2 = (hue1 + 40 + (Math.abs(h >> 8) % 80)) % 360;
  const angle = Math.abs(h >> 16) % 360;
  return `linear-gradient(${angle}deg, hsl(${hue1} 45% 22%), hsl(${hue2} 55% 12%))`;
}
