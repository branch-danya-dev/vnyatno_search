// The stable Telegram viewport pins navigation during a swipe. The visual viewport
// can be smaller while a software keyboard is open.
export function fitViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const root = document.documentElement;
  function update() {
    if (viewport && viewport.scale === 1)
      root.style.setProperty("--visible-height", `${viewport.height}px`);
    else root.style.removeProperty("--visible-height");
  }
  update();
  viewport.addEventListener("resize", update);
  return () => {
    viewport.removeEventListener("resize", update);
    root.style.removeProperty("--visible-height");
  };
}
