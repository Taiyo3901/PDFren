/*
 * Where portalled UI (menus, dialogs) has to be mounted.
 *
 * While an element is fullscreen the browser paints only that element's
 * subtree, so anything portalled to document.body silently disappears. The
 * viewer puts its <main> into fullscreen, so portals have to follow it there.
 */
export function getPortalTarget(): HTMLElement {
  const fullscreenElement = document.fullscreenElement;

  return fullscreenElement instanceof HTMLElement
    ? fullscreenElement
    : document.body;
}
