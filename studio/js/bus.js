// Tiny event bus so the store can raise toasts without importing the UI.
export const bus = new EventTarget();

export function toast(message, kind = 'info', ms = 3200) {
  bus.dispatchEvent(new CustomEvent('toast', { detail: { message, kind, ms } }));
}
