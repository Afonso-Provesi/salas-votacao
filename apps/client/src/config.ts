const DEFAULT_PROXY =
  "https://wsrv.nl/?url={url}&w={w}&h={h}&fit=cover&output=webp&default=1";

function trimSlash(u: string): string {
  return u.replace(/\/+$/, "");
}

export const SERVER_URL: string = trimSlash(
  import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? "http://localhost:4000" : window.location.origin),
);

/** undefined (não definido) -> proxy padrão; "" -> desativado. */
export const IMAGE_PROXY: string =
  import.meta.env.VITE_IMAGE_PROXY === undefined ? DEFAULT_PROXY : import.meta.env.VITE_IMAGE_PROXY.trim();
