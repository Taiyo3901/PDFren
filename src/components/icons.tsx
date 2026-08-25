import type { ReactNode, SVGProps } from "react";

/*
 * A small hand-rolled icon set. The extension has to work offline and we do
 * not want an icon-font dependency, so every glyph is an inline 24x24 stroke
 * path drawn on the same grid with the same stroke width. That keeps optical
 * weight consistent across the toolbar, which text glyphs (the previous
 * approach) could never guarantee across platforms.
 */
export type IconName =
  | "chevron-left"
  | "chevron-right"
  | "chevron-down"
  | "zoom-in"
  | "zoom-out"
  | "fit-width"
  | "folder-open"
  | "split"
  | "swap"
  | "fullscreen"
  | "fullscreen-exit"
  | "search"
  | "outline"
  | "sigma"
  | "pen"
  | "text"
  | "page-plus"
  | "crop"
  | "printer"
  | "save"
  | "close"
  | "help"
  | "sun"
  | "moon"
  | "grid"
  | "trash"
  | "undo"
  | "rotate"
  | "eraser"
  | "copy"
  | "check"
  | "panel-close";

const PATHS: Record<IconName, ReactNode> = {
  "chevron-left": <path d="M15 5l-7 7 7 7" />,
  "chevron-right": <path d="M9 5l7 7-7 7" />,
  "chevron-down": <path d="M5 9l7 7 7-7" />,
  "zoom-in": (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20.5 20.5l-4.7-4.7M11 8.5v5M8.5 11h5" />
    </>
  ),
  "zoom-out": (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20.5 20.5l-4.7-4.7M8.5 11h5" />
    </>
  ),
  "fit-width": (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="M7 12h10M7 12l2.5-2.5M7 12l2.5 2.5M17 12l-2.5-2.5M17 12l-2.5 2.5" />
    </>
  ),
  "folder-open": (
    <path d="M3.5 8.5V6a1.5 1.5 0 011.5-1.5h3.6a1.5 1.5 0 011.2.6l1 1.4H17a1.5 1.5 0 011.5 1.5v1M3.5 8.5h16.2a1 1 0 01.96 1.28l-2.1 7.4a1.5 1.5 0 01-1.44 1.07H5.3a1.5 1.5 0 01-1.5-1.35L3.5 8.5z" />
  ),
  split: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M12 4.5v15" />
    </>
  ),
  swap: <path d="M4 8.5h13m0 0l-3.2-3.2M17 8.5l-3.2 3.2M20 15.5H7m0 0l3.2-3.2M7 15.5l3.2 3.2" />,
  fullscreen: <path d="M4 9V5.5A1.5 1.5 0 015.5 4H9m6 0h3.5A1.5 1.5 0 0120 5.5V9m0 6v3.5a1.5 1.5 0 01-1.5 1.5H15M9 20H5.5A1.5 1.5 0 014 18.5V15" />,
  "fullscreen-exit": <path d="M9 4v3.5A1.5 1.5 0 017.5 9H4m16 0h-3.5A1.5 1.5 0 0115 7.5V4m0 16v-3.5a1.5 1.5 0 011.5-1.5H20M4 15h3.5A1.5 1.5 0 019 16.5V20" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M20 20l-4.9-4.9" />
    </>
  ),
  outline: <path d="M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10" />,
  sigma: <path d="M17 5H7l6 7-6 7h10" />,
  pen: <path d="M4 20l1-4.2L15.4 5.4a2 2 0 012.83 0l.37.37a2 2 0 010 2.83L8.2 19l-4.2 1zM14 7l3 3" />,
  text: <path d="M6 6.5V5h12v1.5M12 5v14M9 19h6" />,
  "page-plus": (
    <>
      <path d="M13 3.5H7A1.5 1.5 0 005.5 5v14A1.5 1.5 0 007 20.5h10a1.5 1.5 0 001.5-1.5V9z" />
      <path d="M13 3.5V9h5.5M12 12v5M9.5 14.5h5" />
    </>
  ),
  crop: <path d="M6.5 2.5v15h15M2.5 6.5h15v15" />,
  printer: (
    <>
      <path d="M7 9V4h10v5M7 18H5.5A1.5 1.5 0 014 16.5v-5A1.5 1.5 0 015.5 10h13a1.5 1.5 0 011.5 1.5v5a1.5 1.5 0 01-1.5 1.5H17" />
      <rect x="7" y="14.5" width="10" height="6" rx="1" />
    </>
  ),
  save: (
    <>
      <path d="M5.5 4.5h10.7L19.5 7.8V18a1.5 1.5 0 01-1.5 1.5H6A1.5 1.5 0 014.5 18V6a1.5 1.5 0 011-1.5z" />
      <path d="M8 4.5v5h7v-5M8 19.5v-5h8v5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.4a2.5 2.5 0 114 2.4c-.9.6-1.6 1-1.6 2.2" />
      <circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
    </>
  ),
  moon: <path d="M20 14.2A8.2 8.2 0 019.8 4 8.5 8.5 0 1020 14.2z" />,
  grid: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
      <path d="M3.5 9.5h17M3.5 15.5h17M9.5 3.5v17M15.5 3.5v17" />
    </>
  ),
  trash: <path d="M4.5 6.5h15M9.5 6.5V4.8a1.3 1.3 0 011.3-1.3h2.4a1.3 1.3 0 011.3 1.3v1.7M6.5 6.5l.8 12.2a1.5 1.5 0 001.5 1.4h6.4a1.5 1.5 0 001.5-1.4l.8-12.2" />,
  undo: <path d="M4 9h9.5a5.5 5.5 0 110 11H8M4 9l4-4M4 9l4 4" />,
  rotate: <path d="M20 12a8 8 0 11-2.6-5.9M20 4.5V10h-5.5" />,
  eraser: <path d="M8.6 19.5H20M4.9 16.2l7-7a2 2 0 012.83 0l3.6 3.6a2 2 0 010 2.83l-4 4H8.5l-3.6-3.6a2 2 0 010-2.83z" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="1.8" />
      <path d="M15.5 8.5v-2A1.5 1.5 0 0014 5H6.5A1.5 1.5 0 005 6.5V14a1.5 1.5 0 001.5 1.5h2" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5 10-11" />,
  "panel-close": (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M10 4.5v15M6.8 10.5L5 12l1.8 1.5" />
    </>
  ),
};

type IconProps = SVGProps<SVGSVGElement> & {
  name: IconName;
  size?: number;
};

export function Icon({ name, size = 18, ...rest }: IconProps) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
