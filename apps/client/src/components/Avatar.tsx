import { initials, type PlayerPublic } from "@salas/shared";
import { readableOn } from "../lib/derive";

interface Props {
  player: Pick<PlayerPublic, "name" | "color" | "connected">;
  size?: "xs" | "sm" | "md" | "lg";
  crown?: boolean;
  title?: string;
}

export function Avatar({ player, size = "md", crown = false, title }: Props) {
  return (
    <span
      className={`avatar avatar--${size}${player.connected ? "" : " avatar--off"}`}
      style={{ background: player.color, color: readableOn(player.color) }}
      title={title ?? player.name}
      aria-hidden="true"
    >
      {initials(player.name)}
      {crown && (
        <svg className="avatar__crown" viewBox="0 0 24 16" aria-hidden="true">
          <path d="M2 14 L4 4 L9 9 L12 2 L15 9 L20 4 L22 14 Z" />
        </svg>
      )}
    </span>
  );
}
