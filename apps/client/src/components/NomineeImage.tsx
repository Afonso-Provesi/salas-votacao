import { initials } from "@salas/shared";
import { useMemo, useState } from "react";
import { gradientFor, imageSources } from "../lib/image";

export const IMAGE_SIZES = {
  card: { w: 320, h: 180 },
  thumb: { w: 112, h: 63 },
} as const;

interface Props {
  id: string;
  name: string;
  url?: string;
  size?: keyof typeof IMAGE_SIZES;
}

type Stage = "proxy" | "original" | "fallback";

/**
 * Caixa 16:9 que nunca quebra o layout: proxy -> URL original -> fallback
 * gerado (gradiente determinístico + iniciais).
 */
export function NomineeImage({ id, name, url, size = "card" }: Props) {
  const { w, h } = IMAGE_SIZES[size];
  const sources = useMemo(() => imageSources(url, w, h), [url, w, h]);
  const initialStage: Stage = !sources ? "fallback" : sources.proxy ? "proxy" : "original";
  const [stage, setStage] = useState<{ url: string | undefined; stage: Stage }>({ url, stage: initialStage });
  // reinicia quando a URL muda
  const current = stage.url === url ? stage.stage : initialStage;
  const [loaded, setLoaded] = useState(false);

  const fail = () => {
    setLoaded(false);
    setStage({ url, stage: current === "proxy" ? "original" : "fallback" });
  };

  return (
    <div className={`nimg nimg--${size}`} style={{ background: gradientFor(id) }}>
      <span className="nimg__initials" aria-hidden="true">
        {initials(name)}
      </span>
      {sources && current !== "fallback" && (
        <img
          key={current}
          className={`nimg__img${loaded ? " is-loaded" : ""}`}
          src={current === "proxy" ? sources.proxy!.src : sources.original}
          srcSet={current === "proxy" ? sources.proxy!.srcSet : undefined}
          width={w}
          height={h}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={fail}
        />
      )}
    </div>
  );
}
