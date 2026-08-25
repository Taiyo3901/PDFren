import type { ReactNode } from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getPortalTarget } from "../pdf/portalTarget";

type MenuProps = {
  trigger: (props: {
    open: boolean;
    toggle: () => void;
    ref: (element: HTMLElement | null) => void;
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
    "aria-controls": string;
  }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  label?: string;
};

/*
 * A portalled dropdown. Menus are anchored to a button inside the pane
 * toolbars, which sit in a clipping, scrolling column - portalling is what
 * keeps the popup from being cut off, and fixed positioning avoids having to
 * compensate for the pane's scroll offset.
 */
export function Menu({ trigger, children, align = "start", label }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(
    null,
  );
  const anchorRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const close = () => setOpen(false);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }

    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;

      const rect = anchor.getBoundingClientRect();
      const menuWidth = menuRef.current?.offsetWidth ?? 220;
      const menuHeight = menuRef.current?.offsetHeight ?? 0;

      const rawLeft = align === "end" ? rect.right - menuWidth : rect.left;
      const left = Math.min(
        Math.max(8, rawLeft),
        Math.max(8, window.innerWidth - menuWidth - 8),
      );

      const below = rect.bottom + 6;
      const top =
        menuHeight > 0 && below + menuHeight > window.innerHeight - 8
          ? Math.max(8, rect.top - menuHeight - 6)
          : below;

      setPosition({ top, left });
    };

    updatePosition();

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [align, open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      anchorRef.current?.focus();
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  return (
    <>
      {trigger({
        open,
        toggle: () => setOpen((value) => !value),
        ref: (element) => {
          anchorRef.current = element;
        },
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": menuId,
      })}

      {open &&
        createPortal(
          <div
            id={menuId}
            ref={menuRef}
            className="menu"
            role="menu"
            aria-label={label}
            style={{
              top: position ? `${position.top}px` : "-9999px",
              left: position ? `${position.left}px` : "-9999px",
              visibility: position ? "visible" : "hidden",
            }}
          >
            {children(close)}
          </div>,
          getPortalTarget(),
        )}
    </>
  );
}

type MenuItemProps = {
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  hint?: string;
};

export function MenuItem({
  icon,
  children,
  onClick,
  disabled,
  danger,
  hint,
}: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? "menu-item is-danger" : "menu-item"}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="menu-item-icon">{icon}</span>
      <span className="menu-item-label">{children}</span>
      {hint && <span className="menu-item-hint">{hint}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="menu-label">{children}</div>;
}
